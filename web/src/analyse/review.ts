// Evaluates every position of a finished game and grades the moves.
import type { Color, GameState, SearchInfo } from '../engine/bridge';
import { formatScore, whiteScore, winChance } from '../lib/chess';

/** A position's evaluation, from White's side. */
export interface PositionEval {
  /** White's chance of winning, 0..1. */
  win: number;
  /** "+0.34", "#3", or the result if the game is over there. */
  text: string;
  /** nf3's move in UCI; none if the game is over. */
  best?: string;
  /** nf3's line from here, in SAN. */
  line: string[];
  depth: number;
}

export type Search = (
  fen: string,
  moves: readonly string[],
) => Promise<{ info: SearchInfo | null; state: GameState }>;

interface Moves {
  startFen: string;
  moves: readonly string[];
}

const LINE_PLIES = 10;
/** How far to follow forced moves after the last position. */
const FORCED_PLIES = 6;

function over(state: GameState): PositionEval {
  if (state.status !== 'checkmate') return { win: 0.5, text: '½-½', line: [], depth: 0 };
  return state.turn === 'w' ? { win: 0, text: '0-1', line: [], depth: 0 } : { win: 1, text: '1-0', line: [], depth: 0 };
}

function fromSearch(info: SearchInfo | null, turn: Color): PositionEval {
  if (!info) return { win: 0.5, text: '–', line: [], depth: 0 };
  const score = whiteScore(info.score, turn);
  return {
    win: Math.round(winChance(score) * 1e4) / 1e4,
    text: formatScore(score),
    best: info.pv[0],
    line: info.san.slice(0, LINE_PLIES),
    depth: info.depth,
  };
}

/**
 * Fills in the evaluations missing from `evals`, reporting each. Works from
 * the last position back, so the engine's hash table already knows what
 * follows. nf3 doesn't look deep when it has only one legal move, so those
 * positions take the evaluation of the one after.
 */
export async function evaluateGame(
  { startFen, moves }: Moves,
  evals: readonly (PositionEval | null)[],
  search: Search,
  onEval: (index: number, e: PositionEval) => void,
): Promise<void> {
  async function last(played: readonly string[], forced: number): Promise<PositionEval> {
    const { info, state } = await search(startFen, played);
    if (state.status !== 'playing') return over(state);
    const only = state.moves.length === 1 ? state.moves[0]! : null;
    if (only && forced > 0) return after(only, await last([...played, only.uci], forced - 1));
    return fromSearch(info, state.turn);
  }
  const after = (move: { uci: string; san: string }, next: PositionEval): PositionEval => ({
    ...next,
    best: move.uci,
    line: [move.san, ...next.line].slice(0, LINE_PLIES),
  });

  let next: PositionEval | null = null;
  for (let i = moves.length; i >= 0; i--) {
    const known: PositionEval | null = evals[i] ?? null;
    if (known) {
      next = known;
      continue;
    }
    if (!next) {
      next = await last(moves, FORCED_PLIES);
    } else {
      // A draw that could have been claimed here wasn't, so the search's score stands.
      const { info, state } = await search(startFen, moves.slice(0, i));
      next = state.moves.length === 1 ? after(state.moves[0]!, next) : fromSearch(info, state.turn);
    }
    onEval(i, next);
  }
}

export type Grade = 'inaccuracy' | 'mistake' | 'blunder';

export const GRADES: readonly { grade: Grade; loss: number; mark: string; label: string; plural: string }[] = [
  { grade: 'blunder', loss: 0.15, mark: '??', label: 'Blunder', plural: 'blunders' },
  { grade: 'mistake', loss: 0.1, mark: '?', label: 'Mistake', plural: 'mistakes' },
  { grade: 'inaccuracy', loss: 0.05, mark: '?!', label: 'Inaccuracy', plural: 'inaccuracies' },
];

export interface Judgement {
  grade: Grade;
  mark: string;
  label: string;
  color: Color;
  /** Evaluations before and after the move, from White's side. */
  before: string;
  after: string;
  /** nf3's line instead, in SAN. */
  line: string[];
}

/** Each move's grade, by the winning chance it lost (Lichess's thresholds); null for good moves and ones not evaluated yet. */
export function gradeMoves({ startFen, moves }: Moves, evals: readonly (PositionEval | null)[]): (Judgement | null)[] {
  const whiteFirst = startFen.split(' ')[1] !== 'b';
  return moves.map((move, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after || before.best === move) return null;
    const color: Color = (i % 2 === 0) === whiteFirst ? 'w' : 'b';
    const loss = color === 'w' ? before.win - after.win : after.win - before.win;
    const g = GRADES.find((x) => loss >= x.loss);
    if (!g) return null;
    return {
      grade: g.grade,
      mark: g.mark,
      label: g.label,
      color,
      before: before.text,
      after: after.text,
      line: before.line,
    };
  });
}

/** Moves played up to and including the next bad move after `ply`, going round to the first; null if there are none. */
export function nextMistake(judged: readonly (Judgement | null)[], ply: number): number | null {
  const later = judged.findIndex((j, i) => j && i >= ply);
  const i = later >= 0 ? later : judged.findIndex((j) => j);
  return i < 0 ? null : i + 1;
}
