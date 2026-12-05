// Standard move-generator test positions with their published leaf counts
// (https://www.chessprogramming.org/Perft_Results). The same numbers are
// asserted by engine/tests/perft.rs.
export interface PerftCase {
  name: string;
  fen: string;
  depth: number;
  expected: number;
}

export const PERFT_CASES: readonly PerftCase[] = [
  {
    name: 'Start position',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    depth: 5,
    expected: 4_865_609,
  },
  {
    name: 'Kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    depth: 4,
    expected: 4_085_603,
  },
  { name: 'Position 3', fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', depth: 5, expected: 674_624 },
  {
    name: 'Position 4',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    depth: 4,
    expected: 422_333,
  },
  {
    name: 'Position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    depth: 4,
    expected: 2_103_487,
  },
];
