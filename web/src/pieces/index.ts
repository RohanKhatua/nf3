// nf3's own piece set: one SVG file per piece, on a 32-unit grid, drawn to
// match the knight on rohankhatua.dev.
import type { PieceCode } from '../lib/chess';
import bB from './bB.svg';
import bK from './bK.svg';
import bN from './bN.svg';
import bP from './bP.svg';
import bQ from './bQ.svg';
import bR from './bR.svg';
import wB from './wB.svg';
import wK from './wK.svg';
import wN from './wN.svg';
import wP from './wP.svg';
import wQ from './wQ.svg';
import wR from './wR.svg';

export const PIECES: Record<PieceCode, string> = { wP, wN, wB, wR, wQ, wK, bP, bN, bB, bR, bQ, bK };

const NAMES = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' } as const;
export function pieceName(p: PieceCode): string {
  return `${p[0] === 'w' ? 'White' : 'Black'} ${NAMES[p[1] as keyof typeof NAMES]}`;
}
