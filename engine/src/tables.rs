//! Precomputed attack sets and Zobrist keys, built once on first use.

use std::sync::OnceLock;

pub struct Tables {
    pub knight: [u64; 64],
    pub king: [u64; 64],
    /// Squares a pawn of each colour on a square attacks.
    pub pawn: [[u64; 64]; 2],
    /// Rays from each square in the eight directions, square itself excluded.
    /// 0..4 run towards higher square indices (N, E, NE, NW), 4..8 towards
    /// lower ones (S, W, SE, SW), which decides how the nearest blocker is found.
    pub rays: [[u64; 64]; 8],
    pub z_piece: [[u64; 64]; 12],
    pub z_castle: [u64; 16],
    pub z_ep: [u64; 8],
    pub z_side: u64,
}

const DIRS: [(i32, i32); 8] = [(0, 1), (1, 0), (1, 1), (-1, 1), (0, -1), (-1, 0), (1, -1), (-1, -1)];

fn on_board(file: i32, rank: i32) -> bool {
    (0..8).contains(&file) && (0..8).contains(&rank)
}

fn leaper(sq: usize, deltas: &[(i32, i32)]) -> u64 {
    let (f, r) = ((sq % 8) as i32, (sq / 8) as i32);
    deltas
        .iter()
        .filter(|(df, dr)| on_board(f + df, r + dr))
        .fold(0, |bb, (df, dr)| bb | 1u64 << ((r + dr) * 8 + f + df))
}

/// xorshift64*: deterministic keys, so hashes are the same on every build.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

fn build() -> Tables {
    let mut t = Tables {
        knight: [0; 64],
        king: [0; 64],
        pawn: [[0; 64]; 2],
        rays: [[0; 64]; 8],
        z_piece: [[0; 64]; 12],
        z_castle: [0; 16],
        z_ep: [0; 8],
        z_side: 0,
    };
    for sq in 0..64 {
        t.knight[sq] = leaper(
            sq,
            &[(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)],
        );
        t.king[sq] = leaper(
            sq,
            &[(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)],
        );
        t.pawn[0][sq] = leaper(sq, &[(-1, 1), (1, 1)]);
        t.pawn[1][sq] = leaper(sq, &[(-1, -1), (1, -1)]);
        for (d, (df, dr)) in DIRS.iter().enumerate() {
            let (mut f, mut r) = ((sq % 8) as i32 + df, (sq / 8) as i32 + dr);
            while on_board(f, r) {
                t.rays[d][sq] |= 1u64 << (r * 8 + f);
                f += df;
                r += dr;
            }
        }
    }
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    for p in 0..12 {
        for sq in 0..64 {
            t.z_piece[p][sq] = rng.next();
        }
    }
    for k in t.z_castle.iter_mut() {
        *k = rng.next();
    }
    for k in t.z_ep.iter_mut() {
        *k = rng.next();
    }
    t.z_side = rng.next();
    t
}

static TABLES: OnceLock<Tables> = OnceLock::new();

#[inline]
pub fn tables() -> &'static Tables {
    TABLES.get_or_init(build)
}

#[inline]
fn ray(occ: u64, sq: usize, dir: usize) -> u64 {
    let rays = &tables().rays[dir];
    let ray = rays[sq];
    let blockers = ray & occ;
    if blockers == 0 {
        return ray;
    }
    let first = if dir < 4 {
        blockers.trailing_zeros()
    } else {
        63 - blockers.leading_zeros()
    };
    ray ^ rays[first as usize]
}

#[inline]
pub fn bishop_attacks(sq: usize, occ: u64) -> u64 {
    ray(occ, sq, 2) | ray(occ, sq, 3) | ray(occ, sq, 6) | ray(occ, sq, 7)
}

#[inline]
pub fn rook_attacks(sq: usize, occ: u64) -> u64 {
    ray(occ, sq, 0) | ray(occ, sq, 1) | ray(occ, sq, 4) | ray(occ, sq, 5)
}
