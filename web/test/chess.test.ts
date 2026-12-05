import { describe, expect, it } from 'vitest';
import { formatLine, formatScore, movePairs, parseFen, whiteScore, whiteShare } from '../src/lib/chess.ts';

describe('chess helpers', () => {
  it('reads a FEN board', () => {
    const board = parseFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    expect(board.get('e4')).toBe('wP');
    expect(board.get('e2')).toBeUndefined();
    expect(board.get('e8')).toBe('bK');
    expect(board.size).toBe(32);
  });

  it('turns engine scores into White-relative text', () => {
    expect(formatScore(whiteScore({ cp: 34 }, 'w'))).toBe('+0.34');
    expect(formatScore(whiteScore({ cp: 34 }, 'b'))).toBe('−0.34');
    expect(formatScore(whiteScore({ mate: 2 }, 'b'))).toBe('-#2');
    expect(formatScore({ cp: 0 })).toBe('0.00');
  });

  it('sizes the eval bar', () => {
    expect(whiteShare({ cp: 0 })).toBe(50);
    expect(whiteShare({ cp: 300 })).toBeGreaterThan(70);
    expect(whiteShare({ mate: -1 })).toBe(0);
  });

  it('numbers moves', () => {
    expect(movePairs(['e4', 'e5', 'Nf3'])).toEqual([
      { n: 1, white: 'e4', black: 'e5' },
      { n: 2, white: 'Nf3', black: undefined },
    ]);
    expect(formatLine(['Nf6', 'Bd3', 'O-O'], 23)).toBe('12… Nf6 13. Bd3 O-O');
  });
});
