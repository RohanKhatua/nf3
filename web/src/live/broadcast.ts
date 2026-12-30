// Lichess broadcasts: over-the-board events (the World Championship, opens,
// national championships) relayed live from the boards. A round's games come
// as PGN: GET /api/stream/broadcast/round/{id}.pgn sends every game once,
// then a game's whole PGN again each time it changes.
import type { Player, Result } from './lichess';

const API = 'https://lichess.org';

export interface BroadcastSummary {
  tour: string;
  round: string;
  roundId: string;
  ongoing: boolean;
  /** Lichess's ranking: 5 is the biggest events. */
  tier: number;
}

export interface RoundGame {
  id: string;
  white: Player;
  black: Player;
  /** "*" while being played, else "1-0", "0-1" or "½-½". */
  status: string;
  /** Seconds the side to move has been thinking, when the round was fetched. */
  thinkTime?: number;
}

export interface RoundInfo {
  tour: string;
  round: string;
  url: string;
  ongoing: boolean;
  games: RoundGame[];
}

export interface PgnGame {
  headers: Record<string, string>;
  sans: string[];
  /** Clock after each move, in seconds, when the broadcast records it. */
  clocks: (number | undefined)[];
  result: string;
}

/** Live broadcasts, most important first. */
export async function liveBroadcasts(signal: AbortSignal): Promise<BroadcastSummary[]> {
  const res = await fetch(`${API}/api/broadcast/top?page=1`, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Lichess answered ${res.status}.`);
  const data = (await res.json()) as {
    active?: { tour?: { name?: string; tier?: number }; round?: { id?: string; name?: string; ongoing?: boolean } }[];
  };
  return (data.active ?? []).flatMap((b) =>
    b.round?.id
      ? [
          {
            tour: b.tour?.name ?? 'Broadcast',
            round: b.round.name ?? '',
            roundId: b.round.id,
            ongoing: !!b.round.ongoing,
            tier: b.tour?.tier ?? 0,
          },
        ]
      : [],
  );
}

/** The biggest broadcast being played right now, if there is one worth leading with. */
export function featuredBroadcast(list: readonly BroadcastSummary[]): BroadcastSummary | undefined {
  return list.find((b) => b.ongoing && b.tier >= 5);
}

export async function roundInfo(roundId: string, signal: AbortSignal): Promise<RoundInfo> {
  const res = await fetch(`${API}/api/broadcast/-/-/${roundId}`, { signal, headers: { Accept: 'application/json' } });
  if (res.status === 404) throw new BroadcastError('Lichess has no broadcast round with that ID.');
  if (!res.ok) throw new BroadcastError(`Lichess answered ${res.status}.`);
  const d = (await res.json()) as {
    round?: { name?: string; url?: string; ongoing?: boolean };
    tour?: { name?: string };
    games?: {
      id: string;
      players?: { name?: string; title?: string; rating?: number }[];
      status?: string;
      thinkTime?: number;
    }[];
  };
  const player = (p?: { name?: string; title?: string; rating?: number }): Player => ({
    name: p?.name ?? '?',
    title: p?.title,
    rating: p?.rating,
  });
  return {
    tour: d.tour?.name ?? 'Broadcast',
    round: d.round?.name ?? '',
    url: d.round?.url ?? `${API}/broadcast`,
    ongoing: !!d.round?.ongoing,
    games: (d.games ?? []).map((g) => ({
      id: g.id,
      white: player(g.players?.[0]),
      black: player(g.players?.[1]),
      status: g.status ?? '*',
      thinkTime: g.thinkTime,
    })),
  };
}

export class BroadcastError extends Error {}

/** Broadcast round ID (8 characters) from an ID or a lichess.org/broadcast/… URL. */
export function parseRoundRef(input: string): string | null {
  const s = input.trim();
  const url = /lichess\.org\/broadcast\/[^/]+\/[^/]+\/([A-Za-z0-9]{8})(?:[/?#]|$)/.exec(s);
  if (url) return url[1]!;
  return /^[A-Za-z0-9]{8}$/.test(s) ? s : null;
}

const RESULT = /^(1-0|0-1|1\/2-1\/2|\*)$/;

/**
 * Takes the complete games off the front of `text` (a PGN stream), returning
 * them and whatever is left over, which may be the start of the next game.
 * A game is complete once its movetext reaches the result token.
 */
export function splitPgn(text: string): { games: string[]; rest: string } {
  const games: string[] = [];
  let start = text.indexOf('[');
  if (start < 0) return { games, rest: text.trim() ? text : '' };
  let i = start;
  while (i < text.length) {
    // Skip the header lines.
    while (i < text.length && text[i] === '[') {
      const nl = text.indexOf('\n', i);
      if (nl < 0) return { games, rest: text.slice(start) };
      i = nl + 1;
    }
    // Scan the movetext for the result outside comments and variations.
    let depth = 0;
    let end = -1;
    let token = '';
    for (; i < text.length; i++) {
      const c = text[i]!;
      if (c === '{') depth++;
      else if (c === '}') depth = Math.max(0, depth - 1);
      else if (depth === 0 && /\s/.test(c)) {
        if (RESULT.test(token)) {
          end = i;
          break;
        }
        token = '';
        continue;
      }
      if (depth === 0 && c !== '}') token += c;
    }
    if (end < 0) return { games, rest: text.slice(start) };
    games.push(text.slice(start, end).trim());
    start = text.indexOf('[', end);
    if (start < 0) return { games, rest: '' };
    i = start;
  }
  return { games, rest: text.slice(start) };
}

function clockSeconds(comment: string): number | undefined {
  const m = /\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/.exec(comment);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined;
}

/** Headers, main-line moves in SAN and clocks from one game's PGN. Variations are skipped. */
export function parsePgn(pgn: string): PgnGame {
  const headers: Record<string, string> = {};
  const lines = pgn.split('\n');
  let first = 0;
  for (; first < lines.length; first++) {
    const line = lines[first]!.trim();
    if (!line) continue;
    const m = /^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]$/.exec(line);
    if (!m) break;
    headers[m[1]!] = m[2]!.replace(/\\(.)/g, '$1');
  }
  const body = lines.slice(first).join('\n');

  const sans: string[] = [];
  const clocks: (number | undefined)[] = [];
  let result = headers.Result ?? '*';
  let i = 0;
  let variation = 0;
  while (i < body.length) {
    const c = body[i]!;
    if (c === '{') {
      const close = body.indexOf('}', i);
      const comment = body.slice(i + 1, close < 0 ? body.length : close);
      if (variation === 0 && sans.length > 0) {
        const t = clockSeconds(comment);
        if (t !== undefined) clocks[sans.length - 1] = t;
      }
      i = close < 0 ? body.length : close + 1;
      continue;
    }
    if (c === ';') {
      const nl = body.indexOf('\n', i);
      i = nl < 0 ? body.length : nl + 1;
      continue;
    }
    if (c === '(') variation++;
    if (c === ')') variation = Math.max(0, variation - 1);
    if (c === '(' || c === ')' || /\s/.test(c)) {
      i++;
      continue;
    }
    let j = i;
    while (j < body.length && !/[\s{}();]/.test(body[j]!)) j++;
    const tok = body.slice(i, j);
    i = j;
    if (variation > 0) continue;
    if (RESULT.test(tok)) {
      result = tok;
      continue;
    }
    const move = tok.replace(/^\d+\.+/, '');
    if (!move || /^\$\d+$/.test(move) || /^[!?]+$/.test(move)) continue;
    sans.push(move);
    clocks.length = sans.length;
  }
  return { headers, sans, clocks, result };
}

/** A player from a game's headers. */
export function pgnPlayer(headers: Record<string, string>, side: 'White' | 'Black', fallback?: Player): Player {
  const elo = Number(headers[`${side}Elo`]);
  return {
    name: headers[side] ?? fallback?.name ?? '?',
    title: headers[`${side}Title`] ?? fallback?.title,
    rating: Number.isFinite(elo) && elo > 0 ? elo : fallback?.rating,
  };
}

/** A PGN result as the result nf3 shows; null while the game is on. */
export function pgnResult(result: string): Result | null {
  switch (result) {
    case '1-0':
      return { status: 'over', winner: 'white' };
    case '0-1':
      return { status: 'over', winner: 'black' };
    case '1/2-1/2':
    case '½-½':
      return { status: 'draw' };
    default:
      return null;
  }
}

/** `url` if it's an https link on lichess.org, else undefined: PGN headers are relayed data, not trusted links. */
export function lichessLink(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'lichess.org' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Game ID of a broadcast game, from its GameURL header. */
export function pgnGameId(headers: Record<string, string>): string | undefined {
  return /\/([A-Za-z0-9]{8})\/?$/.exec(headers.GameURL ?? '')?.[1];
}

/** Streams a round's games as they change, until the round's stream closes or `signal` aborts. */
export async function* streamRound(roundId: string, signal: AbortSignal): AsyncGenerator<PgnGame[]> {
  const res = await fetch(`${API}/api/stream/broadcast/round/${roundId}.pgn`, { signal });
  if (res.status === 404) throw new BroadcastError('Lichess has no broadcast round with that ID.');
  if (!res.ok || !res.body) throw new BroadcastError(`Lichess answered ${res.status}.`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { games, rest } = splitPgn(buffer);
      buffer = rest;
      if (games.length) yield games.map(parsePgn);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
