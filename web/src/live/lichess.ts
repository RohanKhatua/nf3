// Live games from Lichess's public API: no account or token needed, and it
// allows cross-origin requests, so the browser talks to it directly.
//
// GET /api/stream/game/{id} is NDJSON: a description of the game, then one
// line per position from the start ({fen, lm, wc, bc}), then a line each time
// a move is played, and finally the game again with its result.

import { parseFen } from '../lib/chess';

const API = 'https://lichess.org';

export const TV_CHANNELS = [
  { key: 'best', label: 'Top rated' },
  { key: 'bullet', label: 'Bullet' },
  { key: 'blitz', label: 'Blitz' },
  { key: 'rapid', label: 'Rapid' },
  { key: 'classical', label: 'Classical' },
] as const;
export type TvChannel = (typeof TV_CHANNELS)[number]['key'];

export const isTvChannel = (s: string): s is TvChannel => TV_CHANNELS.some((c) => c.key === s);

export interface Player {
  name: string;
  title?: string;
  rating?: number;
  /** Engine accounts on Lichess TV's bot channel; shown as BOT. */
  bot?: boolean;
}

export interface GameMeta {
  id: string;
  white: Player;
  black: Player;
  /** "bullet", "blitz", "rapid", "classical", "correspondence"… */
  speed?: string;
  rated?: boolean;
  /** "standard", "fromPosition", or a variant nf3 can't follow. */
  variant: string;
  /** Tournament and round, for broadcast games. */
  event?: string;
  /** Where to watch it on Lichess, if not lichess.org/{id}. */
  url?: string;
}

export interface Position {
  fen: string;
  /** The move that led here, in UCI. Absent for the starting position. */
  lm?: string;
  /** Clocks in seconds when the position arrived. */
  wc?: number;
  bc?: number;
}

export interface Result {
  /** Lichess status name: "mate", "resign", "outoftime", "draw", "stalemate"… */
  status: string;
  winner?: 'white' | 'black';
}

export type StreamEvent =
  | { type: 'game'; game: GameMeta }
  | { type: 'position'; position: Position }
  | { type: 'end'; result: Result };

const ONGOING = new Set(['created', 'started']);

/** Lichess game ID from an ID or a game URL (lichess.org/abcdEFGH, with or without a colour or player suffix). */
export function parseGameRef(input: string): string | null {
  const s = input.trim();
  const m =
    /^(?:https?:\/\/)?(?:[a-z]+\.)?lichess\.org\/(?:game\/)?([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:[/?#].*)?$/.exec(s) ??
    /^([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?$/.exec(s);
  return m ? m[1]! : null;
}

/**
 * The stream's `lm` leaves out the promotion piece ("g2g1" for g1=Q); this
 * adds it back by looking at the positions before and after the move.
 */
export function withPromotion(lm: string, before: string | null, after: string): string {
  if (lm.length !== 4 || before === null || !/[18]$/.test(lm)) return lm;
  const mover = parseFen(before).get(lm.slice(0, 2));
  if (mover?.[1] !== 'P') return lm;
  const promoted = parseFen(after).get(lm.slice(2, 4));
  return promoted && promoted[1] !== 'P' ? lm + promoted[1]!.toLowerCase() : lm;
}

export const gameUrl = (id: string) => `${API}/${id}`;

function player(p: unknown): Player {
  const o = (p ?? {}) as { user?: { name?: string; title?: string }; rating?: number; aiLevel?: number };
  const name = o.user?.name ?? (o.aiLevel ? `Stockfish level ${o.aiLevel}` : 'Anonymous');
  return { name, title: o.user?.title, rating: o.rating, bot: o.user?.title === 'BOT' };
}

function statusName(s: unknown): string | undefined {
  if (typeof s === 'string') return s;
  if (s && typeof s === 'object' && 'name' in s && typeof s.name === 'string') return s.name;
  return undefined;
}

/** Turns one line of the game stream into an event, or null for lines nf3 doesn't use. */
export function parseStreamLine(line: unknown): StreamEvent | null {
  if (!line || typeof line !== 'object') return null;
  const o = line as Record<string, unknown>;
  if (typeof o.fen === 'string' && !('players' in o)) {
    return {
      type: 'position',
      position: {
        fen: o.fen,
        lm: typeof o.lm === 'string' ? o.lm : undefined,
        wc: typeof o.wc === 'number' ? o.wc : undefined,
        bc: typeof o.bc === 'number' ? o.bc : undefined,
      },
    };
  }
  if (typeof o.id === 'string' && o.players && typeof o.players === 'object') {
    const status = statusName(o.status);
    if (status && !ONGOING.has(status)) {
      const winner = o.winner === 'white' || o.winner === 'black' ? o.winner : undefined;
      return { type: 'end', result: { status, winner } };
    }
    const players = o.players as { white?: unknown; black?: unknown };
    const variant = o.variant as { key?: string } | string | undefined;
    return {
      type: 'game',
      game: {
        id: o.id,
        white: player(players.white),
        black: player(players.black),
        speed: typeof o.speed === 'string' ? o.speed : undefined,
        rated: typeof o.rated === 'boolean' ? o.rated : undefined,
        variant: (typeof variant === 'string' ? variant : variant?.key) ?? 'standard',
      },
    };
  }
  return null;
}

/** Splits a stream of bytes into parsed JSON lines; blank lines (keep-alives) are skipped. */
export async function* ndjson(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown[]> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      const parsed = lines.filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
      // One batch per network chunk, so a replay of the whole game is one update.
      if (parsed.length) yield parsed;
    }
    if (buffer.trim()) yield [JSON.parse(buffer) as unknown];
  } finally {
    // Closes the connection if the reader stopped early.
    reader.cancel().catch(() => {});
  }
}

async function get(path: string, signal: AbortSignal, accept = 'application/json'): Promise<Response> {
  const res = await fetch(API + path, { signal, headers: { Accept: accept } });
  if (res.status === 404) throw new LichessError('Lichess has no game with that ID.');
  if (res.status === 429) throw new LichessError('Lichess is rate-limiting this browser; try again in a minute.');
  if (!res.ok) throw new LichessError(`Lichess answered ${res.status}.`);
  return res;
}

export class LichessError extends Error {}

/** The game currently on a Lichess TV channel. */
export async function tvGame(channel: TvChannel, signal: AbortSignal): Promise<string> {
  const res = await get('/api/tv/channels', signal);
  const all = (await res.json()) as Record<string, { gameId?: string } | undefined>;
  const id = all[channel]?.gameId;
  if (!id) throw new LichessError(`Nothing is on Lichess TV's ${channel} channel right now.`);
  return id;
}

/** Streams a game's events in batches until it ends or `signal` aborts. */
export async function* streamGame(id: string, signal: AbortSignal): AsyncGenerator<StreamEvent[]> {
  const res = await get(`/api/stream/game/${id}`, signal, 'application/x-ndjson');
  if (!res.body) throw new LichessError('The browser gave no response body.');
  for await (const batch of ndjson(res.body)) {
    yield batch.map(parseStreamLine).filter((e): e is StreamEvent => e !== null);
  }
}

export function resultText(result: Result): string {
  const { status, winner } = result;
  const who = winner === 'white' ? 'White' : 'Black';
  const loser = winner === 'white' ? 'Black' : 'White';
  switch (status) {
    case 'mate':
      return `Checkmate. ${who} wins.`;
    case 'resign':
      return `${loser} resigned. ${who} wins.`;
    case 'outoftime':
      return winner ? `${loser} ran out of time. ${who} wins.` : 'Time out. Draw.';
    case 'timeout':
      return winner ? `${loser} left the game. ${who} wins.` : 'Draw.';
    case 'stalemate':
      return 'Stalemate. Draw.';
    case 'draw':
      return 'Draw.';
    case 'aborted':
      return 'The game was aborted.';
    case 'noStart':
      return 'The game never started.';
    default:
      return winner ? `${who} wins.` : 'The game is over.';
  }
}
