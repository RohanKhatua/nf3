// Small helpers for drawing positions; the rules live in the engine.
import type { Color, Score, Status } from '../engine/bridge';

export type PieceCode = `${Color}${'P' | 'N' | 'B' | 'R' | 'Q' | 'K'}`;

/** Square names a1..h8 in engine order (a1 = 0). */
export const SQUARES: readonly string[] = Array.from({ length: 64 }, (_, i) => 'abcdefgh'[i % 8]! + String(1 + (i >> 3)));

/** Pieces by square name, from the board part of a FEN. */
export function parseFen(fen: string): Map<string, PieceCode> {
  const board = new Map<string, PieceCode>();
  const rows = fen.split(' ')[0]!.split('/');
  rows.forEach((row, i) => {
    let file = 0;
    for (const c of row) {
      if (c >= '1' && c <= '8') {
        file += Number(c);
      } else {
        const color: Color = c === c.toUpperCase() ? 'w' : 'b';
        board.set('abcdefgh'[file]! + String(8 - i), `${color}${c.toUpperCase()}` as PieceCode);
        file += 1;
      }
    }
  });
  return board;
}

/** Score from White's side: positive is good for White. */
export function whiteScore(score: Score, turn: Color): Score {
  const sign = turn === 'w' ? 1 : -1;
  return 'mate' in score ? { mate: score.mate * sign } : { cp: score.cp * sign };
}

/** "+0.34", "-1.20", "#3", "-#2" — White's view. */
export function formatScore(score: Score): string {
  if ('mate' in score) return score.mate > 0 ? `#${score.mate}` : `-#${-score.mate}`;
  const pawns = score.cp / 100;
  return `${pawns > 0 ? '+' : pawns < 0 ? '−' : ''}${Math.abs(pawns).toFixed(2)}`;
}

/** Chance of winning at a score, 0..1. Logistic in centipawns. */
export function winChance(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-score.cp / 250));
}

/** How much of the eval bar is White's, 0..100. */
export function whiteShare(score: Score): number {
  const chance = winChance(score) * 100;
  if ('mate' in score) return chance;
  return Math.round(Math.min(97, Math.max(3, chance)) * 10) / 10;
}

/** Half-moves played before the position in a FEN, by its move number and side to move. */
export function firstPly(fen: string): number {
  const fields = fen.split(' ');
  return (Math.max(1, Number(fields[5]) || 1) - 1) * 2 + (fields[1] === 'b' ? 1 : 0);
}

/** "1. e4 e5 2. Nf3" style move pairs; `first` is the half-moves played before the first of them. */
export function movePairs(sans: readonly string[], first = 0): { n: number; white?: string; black?: string }[] {
  const pairs: { n: number; white?: string; black?: string }[] = [];
  let n = Math.floor(first / 2) + 1;
  // When Black starts, the first pair has no White move.
  for (let i = first % 2 === 0 ? 0 : -1; i < sans.length; i += 2) pairs.push({ n: n++, white: sans[i], black: sans[i + 1] });
  return pairs;
}

/** A principal variation as "12… Nf6 13. Bd3": `ply` is the number of moves already played. */
export function formatLine(sans: readonly string[], ply: number): string {
  return sans
    .map((san, i) => {
      const p = ply + i;
      const n = Math.floor(p / 2) + 1;
      if (p % 2 === 0) return `${n}. ${san}`;
      return i === 0 ? `${n}… ${san}` : san;
    })
    .join(' ');
}

/** A chess clock: "3:07", or "8.4" under ten seconds. */
export function formatClock(seconds: number): string {
  if (seconds < 10) return Math.max(0, seconds).toFixed(1);
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

export function formatRate(nodes: number, ms: number): string {
  const perSecond = (nodes / Math.max(ms, 1)) * 1000;
  return perSecond >= 1e6 ? `${(perSecond / 1e6).toFixed(1)}M` : `${Math.round(perSecond / 1000)}k`;
}

export function statusText(status: Status, turn: Color, player: Color): string {
  switch (status) {
    case 'checkmate':
      return turn === player ? 'Checkmate. nf3 wins.' : 'Checkmate. You win.';
    case 'stalemate':
      return 'Stalemate. Draw.';
    case 'repetition':
      return 'Draw by threefold repetition.';
    case 'fifty-moves':
      return 'Draw by the fifty-move rule.';
    case 'insufficient-material':
      return 'Draw: neither side can mate.';
    case 'playing':
      return turn === player ? 'Your move.' : 'nf3 is thinking…';
  }
}
