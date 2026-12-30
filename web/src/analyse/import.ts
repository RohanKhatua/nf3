// Getting finished games in: PGN text from anywhere, or straight from Lichess.
import { START_FEN } from '../engine/bridge';
import { firstPly, formatLine } from '../lib/chess';
import { lichessLink, parsePgn, pgnPlayer, type PgnGame } from '../live/broadcast';
import { parseGameRef, type Player } from '../live/lichess';
import type { PositionEval } from './review';

export interface ImportedGame {
  /** The same players, start and moves always give the same id. */
  id: string;
  white: Player;
  black: Player;
  /** "1-0", "0-1", "1/2-1/2" or "*". */
  result: string;
  event?: string;
  date?: string;
  /** On Lichess, if that's where it was played. */
  url?: string;
  startFen: string;
  /** In UCI, and the same moves in SAN. */
  moves: string[];
  sans: string[];
  /** One per position, so one more than there are moves; null until evaluated. */
  evals: (PositionEval | null)[];
}

/** Why a game couldn't be imported, in words for the page. */
export class ImportError extends Error {}

const HEADER = /^\s*\[\w+\s+"/;

/**
 * The games in a PGN file. A game starts at the first header after some
 * moves, so games without a result (or, for one game, without headers) work;
 * the broadcast stream's splitPgn waits for the result instead.
 */
export function splitPgnFile(text: string): string[] {
  const games: string[] = [];
  let lines: string[] = [];
  let moves = false;
  let comment = false;
  const finish = () => {
    if (lines.some((l) => l.trim())) games.push(lines.join('\n'));
    lines = [];
    moves = false;
  };
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const header = !comment && HEADER.test(line);
    if (header && moves) finish();
    if (!header && line.trim()) moves = true;
    lines.push(line);
    if (header) continue;
    for (const c of line) {
      if (c === '{') comment = true;
      else if (c === '}') comment = false;
      else if (c === ';' && !comment) break;
    }
  }
  finish();
  return games;
}

export const readGames = (text: string): PgnGame[] => splitPgnFile(text).map(parsePgn);

/** What was pasted: a Lichess game (link or ID) or PGN. Throws ImportError for nothing, or a link to anywhere else. */
export function readInput(input: string): { kind: 'lichess'; id: string } | { kind: 'pgn'; text: string } {
  const text = input.trim();
  if (!text) throw new ImportError('Paste a PGN or a Lichess game link first.');
  const id = parseGameRef(text);
  if (id) return { kind: 'lichess', id };
  if (/^(https?:\/\/|www\.|lichess\.org|chess\.com)\S*$/i.test(text)) {
    throw new ImportError('nf3 can only open links to Lichess games. For any other game, paste its PGN.');
  }
  return { kind: 'pgn', text };
}

/** 53-bit string hash (cyrb53), in base 36. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** A header's value, unless it's PGN for "unknown" ("?", "-", "????.??.??"). */
const known = (value: string | undefined) => (value && /[^?.\-\s]/.test(value) ? value : undefined);

export type ToUci = (fen: string, sans: readonly string[]) => Promise<{ moves: string[]; error?: string }>;

/** Checks a game's moves with the engine; throws ImportError if nf3 can't follow it. */
export async function prepare(pgn: PgnGame, toUci: ToUci): Promise<ImportedGame> {
  const { headers } = pgn;
  const variant = known(headers.Variant);
  if (variant && !/^(standard|chess|normal|from position)$/i.test(variant)) {
    throw new ImportError(`This game's variant is ${variant}; nf3 only knows standard chess.`);
  }
  const sans = pgn.sans.map((s) => s.replace(/[!?]+$/, ''));
  if (sans.length === 0) throw new ImportError('This game has no moves to analyse.');
  const startFen = headers.FEN ?? START_FEN;
  const { moves, error } = await toUci(startFen, sans);
  if (error?.startsWith('invalid FEN')) throw new ImportError("nf3 can't read this game's starting position.");
  if (error) {
    const move = formatLine([sans[moves.length]!.slice(0, 20)], firstPly(startFen) + moves.length);
    throw new ImportError(`nf3 couldn't follow this game: “${move}” isn't a legal move there.`);
  }
  const white = pgnPlayer(headers, 'White');
  const black = pgnPlayer(headers, 'Black');
  return {
    id: hash([white.name, black.name, headers.Date ?? '', startFen, ...moves].join('|')),
    white,
    black,
    result: pgn.result,
    event: known(headers.Event),
    date: known(headers.Date),
    url: lichessLink(headers.GameURL) ?? lichessLink(headers.Site),
    startFen,
    moves,
    sans,
    evals: Array.from({ length: moves.length + 1 }, () => null),
  };
}

const API = 'https://lichess.org';
/** How many of a player's games to list. */
const RECENT = 20;
const STANDARD = 'ultraBullet,bullet,blitz,rapid,classical,correspondence';

async function get(path: string, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(API + path, { signal, headers: { Accept: 'application/x-chess-pgn' } });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ImportError("Couldn't reach Lichess. Check your connection and try again.");
  }
  if (res.status === 429) throw new ImportError('Lichess is rate-limiting this browser; try again in a minute.');
  if (!res.ok && res.status !== 404) throw new ImportError(`Lichess answered ${res.status}.`);
  return res;
}

export async function fetchLichessGame(id: string, signal: AbortSignal): Promise<PgnGame[]> {
  const res = await get(`/game/export/${id}?evals=false&clocks=false&literate=false`, signal);
  if (res.status === 404) throw new ImportError('Lichess has no game with that ID.');
  return readGames(await res.text());
}

/** A player's latest games of standard chess, newest first. */
export async function fetchLichessUser(name: string, signal: AbortSignal): Promise<PgnGame[]> {
  const user = encodeURIComponent(name);
  const res = await get(`/api/games/user/${user}?max=${RECENT}&perfType=${STANDARD}`, signal);
  if (res.status === 404) {
    const exists = (await get(`/api/user/${user}`, signal)).ok;
    throw new ImportError(
      exists
        ? `Lichess won't list ${name}'s games here. Open a game on Lichess and paste its link or PGN instead.`
        : `Lichess has no player called ${name}.`,
    );
  }
  const games = readGames(await res.text());
  if (games.length === 0) throw new ImportError(`${name} has no games of standard chess on Lichess.`);
  return games;
}
