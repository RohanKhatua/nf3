//! Position: bitboards plus a mailbox, FEN, move generation, make/unmake.
//!
//! Squares run a1 = 0 .. h8 = 63. Pieces are `colour * 6 + kind`, with kinds
//! pawn, knight, bishop, rook, queen, king. A move is 16 bits:
//! `from | to << 6 | flag << 12`, with the usual flags (see `mv`).

use crate::tables::{bishop_attacks, rook_attacks, tables};

pub const WHITE: usize = 0;
pub const BLACK: usize = 1;

pub const PAWN: usize = 0;
pub const KNIGHT: usize = 1;
pub const BISHOP: usize = 2;
pub const ROOK: usize = 3;
pub const QUEEN: usize = 4;
pub const KING: usize = 5;

/// Empty mailbox square.
pub const NONE: u8 = 12;
/// No en passant square.
pub const NO_SQ: u8 = 64;

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

pub mod mv {
    pub const QUIET: u16 = 0;
    pub const DOUBLE_PUSH: u16 = 1;
    pub const KING_CASTLE: u16 = 2;
    pub const QUEEN_CASTLE: u16 = 3;
    pub const CAPTURE: u16 = 4;
    pub const EP_CAPTURE: u16 = 5;
    /// Promotions are 8..=11 (knight, bishop, rook, queen); +4 for a capture.
    pub const PROMO: u16 = 8;
    pub const PROMO_CAPTURE: u16 = 12;

    #[inline]
    pub fn new(from: usize, to: usize, flag: u16) -> u16 {
        from as u16 | (to as u16) << 6 | flag << 12
    }
    #[inline]
    pub fn from(m: u16) -> usize {
        (m & 63) as usize
    }
    #[inline]
    pub fn to(m: u16) -> usize {
        ((m >> 6) & 63) as usize
    }
    #[inline]
    pub fn flag(m: u16) -> u16 {
        m >> 12
    }
    #[inline]
    pub fn is_capture(m: u16) -> bool {
        flag(m) & 4 != 0
    }
    #[inline]
    pub fn is_promo(m: u16) -> bool {
        flag(m) & 8 != 0
    }
    /// The piece kind a promotion makes (knight..queen).
    #[inline]
    pub fn promo_kind(m: u16) -> usize {
        (flag(m) & 3) as usize + 1
    }
}

pub fn square_name(sq: usize) -> String {
    let f = (b'a' + (sq % 8) as u8) as char;
    let r = (b'1' + (sq / 8) as u8) as char;
    format!("{f}{r}")
}

pub fn parse_square(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.len() != 2 || !(b'a'..=b'h').contains(&b[0]) || !(b'1'..=b'8').contains(&b[1]) {
        return None;
    }
    Some(((b[1] - b'1') * 8 + (b[0] - b'a')) as usize)
}

pub fn move_to_uci(m: u16) -> String {
    let mut s = square_name(mv::from(m));
    s.push_str(&square_name(mv::to(m)));
    if mv::is_promo(m) {
        s.push(b"nbrq"[mv::promo_kind(m) - 1] as char);
    }
    s
}

#[derive(Clone, Copy)]
pub struct MoveList {
    pub moves: [u16; 256],
    pub len: usize,
}

impl MoveList {
    pub fn new() -> Self {
        MoveList {
            moves: [0; 256],
            len: 0,
        }
    }
    #[inline]
    fn push(&mut self, m: u16) {
        self.moves[self.len] = m;
        self.len += 1;
    }
    pub fn as_slice(&self) -> &[u16] {
        &self.moves[..self.len]
    }
}

impl Default for MoveList {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Clone, Copy)]
struct Undo {
    mv: u16,
    captured: u8,
    castling: u8,
    ep: u8,
    halfmove: u16,
    hash: u64,
}

/// Castling rights left after a move touches a square.
const CASTLE_MASK: [u8; 64] = {
    let mut m = [15u8; 64];
    m[0] = 15 & !2; // a1: white queenside
    m[7] = 15 & !1; // h1: white kingside
    m[4] = 15 & !3; // e1
    m[56] = 15 & !8; // a8: black queenside
    m[63] = 15 & !4; // h8: black kingside
    m[60] = 15 & !12; // e8
    m
};

#[inline]
pub fn bits(mut bb: u64) -> impl Iterator<Item = usize> {
    std::iter::from_fn(move || {
        if bb == 0 {
            None
        } else {
            let sq = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            Some(sq)
        }
    })
}

#[derive(Clone)]
pub struct Board {
    pub pieces: [u64; 12],
    pub colors: [u64; 2],
    pub mailbox: [u8; 64],
    pub side: usize,
    /// 1 = white kingside, 2 = white queenside, 4 = black kingside, 8 = black queenside.
    pub castling: u8,
    pub ep: u8,
    pub halfmove: u16,
    pub fullmove: u16,
    pub hash: u64,
    history: Vec<Undo>,
}

impl Default for Board {
    fn default() -> Self {
        Self::startpos()
    }
}

impl Board {
    fn empty() -> Self {
        Board {
            pieces: [0; 12],
            colors: [0; 2],
            mailbox: [NONE; 64],
            side: WHITE,
            castling: 0,
            ep: NO_SQ,
            halfmove: 0,
            fullmove: 1,
            hash: 0,
            history: Vec::with_capacity(256),
        }
    }

    pub fn startpos() -> Self {
        Self::from_fen(START_FEN).expect("start position")
    }

    pub fn from_fen(fen: &str) -> Result<Self, String> {
        let mut b = Self::empty();
        let mut parts = fen.split_whitespace();
        let placement = parts.next().ok_or("empty FEN")?;
        let (mut rank, mut file) = (7i32, 0i32);
        for c in placement.chars() {
            match c {
                '/' => {
                    if file != 8 {
                        return Err("bad rank length".into());
                    }
                    rank -= 1;
                    file = 0;
                }
                '1'..='8' => file += c as i32 - '0' as i32,
                _ => {
                    let idx = "PNBRQKpnbrqk".find(c).ok_or_else(|| format!("bad piece '{c}'"))?;
                    if !(0..8).contains(&file) || rank < 0 {
                        return Err("piece off the board".into());
                    }
                    b.put(idx as u8, (rank * 8 + file) as usize);
                    file += 1;
                }
            }
            if file > 8 {
                return Err("bad rank length".into());
            }
        }
        if rank != 0 || file != 8 {
            return Err("bad board layout".into());
        }
        if b.pieces[KING].count_ones() != 1 || b.pieces[6 + KING].count_ones() != 1 {
            return Err("each side needs exactly one king".into());
        }
        b.side = match parts.next().unwrap_or("w") {
            "w" => WHITE,
            "b" => BLACK,
            s => return Err(format!("bad side '{s}'")),
        };
        for c in parts.next().unwrap_or("-").chars() {
            b.castling |= match c {
                'K' => 1,
                'Q' => 2,
                'k' => 4,
                'q' => 8,
                '-' => 0,
                _ => return Err(format!("bad castling '{c}'")),
            };
        }
        // Drop rights the pieces can't back up, so movegen can trust them.
        let has = |b: &Board, p: usize, sq: usize| b.mailbox[sq] == p as u8;
        if !(has(&b, KING, 4) && has(&b, ROOK, 7)) {
            b.castling &= !1;
        }
        if !(has(&b, KING, 4) && has(&b, ROOK, 0)) {
            b.castling &= !2;
        }
        if !(has(&b, 6 + KING, 60) && has(&b, 6 + ROOK, 63)) {
            b.castling &= !4;
        }
        if !(has(&b, 6 + KING, 60) && has(&b, 6 + ROOK, 56)) {
            b.castling &= !8;
        }
        let ep = parts.next().unwrap_or("-");
        b.ep = if ep == "-" {
            NO_SQ
        } else {
            parse_square(ep).ok_or("bad en passant square")? as u8
        };
        b.halfmove = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        b.fullmove = parts.next().and_then(|s| s.parse().ok()).unwrap_or(1).max(1);
        if b.attacked(b.king_sq(b.side ^ 1), b.side) {
            return Err("side not to move is in check".into());
        }
        b.hash = b.compute_hash();
        Ok(b)
    }

    pub fn to_fen(&self) -> String {
        let mut s = String::with_capacity(90);
        for rank in (0..8).rev() {
            let mut empty = 0;
            for file in 0..8 {
                let p = self.mailbox[rank * 8 + file];
                if p == NONE {
                    empty += 1;
                } else {
                    if empty > 0 {
                        s.push((b'0' + empty) as char);
                        empty = 0;
                    }
                    s.push(b"PNBRQKpnbrqk"[p as usize] as char);
                }
            }
            if empty > 0 {
                s.push((b'0' + empty) as char);
            }
            if rank > 0 {
                s.push('/');
            }
        }
        s.push_str(if self.side == WHITE { " w " } else { " b " });
        if self.castling == 0 {
            s.push('-');
        }
        for (bit, c) in [(1, 'K'), (2, 'Q'), (4, 'k'), (8, 'q')] {
            if self.castling & bit != 0 {
                s.push(c);
            }
        }
        s.push(' ');
        s.push_str(&if self.ep == NO_SQ {
            "-".to_string()
        } else {
            square_name(self.ep as usize)
        });
        s.push_str(&format!(" {} {}", self.halfmove, self.fullmove));
        s
    }

    fn compute_hash(&self) -> u64 {
        let t = tables();
        let mut h = 0;
        for sq in 0..64 {
            let p = self.mailbox[sq];
            if p != NONE {
                h ^= t.z_piece[p as usize][sq];
            }
        }
        h ^= t.z_castle[self.castling as usize];
        if self.ep != NO_SQ {
            h ^= t.z_ep[self.ep as usize % 8];
        }
        if self.side == BLACK {
            h ^= t.z_side;
        }
        h
    }

    #[inline]
    fn put(&mut self, p: u8, sq: usize) {
        let bit = 1u64 << sq;
        self.pieces[p as usize] |= bit;
        self.colors[p as usize / 6] |= bit;
        self.mailbox[sq] = p;
        self.hash ^= tables().z_piece[p as usize][sq];
    }

    #[inline]
    fn remove(&mut self, sq: usize) -> u8 {
        let p = self.mailbox[sq];
        let bit = 1u64 << sq;
        self.pieces[p as usize] &= !bit;
        self.colors[p as usize / 6] &= !bit;
        self.mailbox[sq] = NONE;
        self.hash ^= tables().z_piece[p as usize][sq];
        p
    }

    #[inline]
    pub fn occupied(&self) -> u64 {
        self.colors[0] | self.colors[1]
    }

    #[inline]
    pub fn piece_bb(&self, color: usize, kind: usize) -> u64 {
        self.pieces[color * 6 + kind]
    }

    #[inline]
    pub fn king_sq(&self, color: usize) -> usize {
        self.pieces[color * 6 + KING].trailing_zeros() as usize
    }

    /// Is `sq` attacked by any piece of colour `by`?
    #[inline]
    pub fn attacked(&self, sq: usize, by: usize) -> bool {
        let t = tables();
        let occ = self.occupied();
        let p = |k| self.pieces[by * 6 + k];
        t.pawn[by ^ 1][sq] & p(PAWN) != 0
            || t.knight[sq] & p(KNIGHT) != 0
            || t.king[sq] & p(KING) != 0
            || bishop_attacks(sq, occ) & (p(BISHOP) | p(QUEEN)) != 0
            || rook_attacks(sq, occ) & (p(ROOK) | p(QUEEN)) != 0
    }

    #[inline]
    pub fn in_check(&self) -> bool {
        self.attacked(self.king_sq(self.side), self.side ^ 1)
    }

    /// Pseudo-legal moves; `captures_only` also keeps queen promotions (for quiescence).
    pub fn generate(&self, list: &mut MoveList, captures_only: bool) {
        let t = tables();
        let us = self.side;
        let them = us ^ 1;
        let own = self.colors[us];
        let enemy = self.colors[them];
        let occ = own | enemy;
        let targets = if captures_only { enemy } else { !own };

        // Pawns
        let (fwd, start_rank, promo_rank): (i32, usize, usize) = if us == WHITE { (8, 1, 7) } else { (-8, 6, 0) };
        for from in bits(self.piece_bb(us, PAWN)) {
            let to = (from as i32 + fwd) as usize;
            if occ & (1u64 << to) == 0 {
                if to / 8 == promo_rank {
                    self.push_promos(list, from, to, mv::PROMO, captures_only);
                } else if !captures_only {
                    list.push(mv::new(from, to, mv::QUIET));
                    let to2 = (to as i32 + fwd) as usize;
                    if from / 8 == start_rank && occ & (1u64 << to2) == 0 {
                        list.push(mv::new(from, to2, mv::DOUBLE_PUSH));
                    }
                }
            }
            for to in bits(t.pawn[us][from] & enemy) {
                if to / 8 == promo_rank {
                    self.push_promos(list, from, to, mv::PROMO_CAPTURE, false);
                } else {
                    list.push(mv::new(from, to, mv::CAPTURE));
                }
            }
            if self.ep != NO_SQ && t.pawn[us][from] & (1u64 << self.ep) != 0 {
                list.push(mv::new(from, self.ep as usize, mv::EP_CAPTURE));
            }
        }

        // Pieces
        for kind in KNIGHT..=KING {
            for from in bits(self.piece_bb(us, kind)) {
                let attacks = match kind {
                    KNIGHT => t.knight[from],
                    BISHOP => bishop_attacks(from, occ),
                    ROOK => rook_attacks(from, occ),
                    QUEEN => bishop_attacks(from, occ) | rook_attacks(from, occ),
                    _ => t.king[from],
                };
                for to in bits(attacks & targets) {
                    let flag = if enemy & (1u64 << to) != 0 {
                        mv::CAPTURE
                    } else {
                        mv::QUIET
                    };
                    list.push(mv::new(from, to, flag));
                }
            }
        }

        // Castling: path empty, king not in check and not passing through an
        // attacked square. The destination is checked by the legality test.
        if !captures_only {
            let (k_bit, q_bit, base) = if us == WHITE { (1, 2, 0) } else { (4, 8, 56) };
            if self.castling & (k_bit | q_bit) != 0 && !self.attacked(base + 4, them) {
                if self.castling & k_bit != 0 && occ & (0b0110_0000u64 << base) == 0 && !self.attacked(base + 5, them) {
                    list.push(mv::new(base + 4, base + 6, mv::KING_CASTLE));
                }
                if self.castling & q_bit != 0 && occ & (0b0000_1110u64 << base) == 0 && !self.attacked(base + 3, them) {
                    list.push(mv::new(base + 4, base + 2, mv::QUEEN_CASTLE));
                }
            }
        }
    }

    fn push_promos(&self, list: &mut MoveList, from: usize, to: usize, base: u16, queen_only: bool) {
        if queen_only {
            list.push(mv::new(from, to, base + 3));
        } else {
            for k in (0..4).rev() {
                list.push(mv::new(from, to, base + k));
            }
        }
    }

    /// Plays a pseudo-legal move. Returns false (and takes it back) if it
    /// leaves the mover's king in check.
    pub fn make(&mut self, m: u16) -> bool {
        let t = tables();
        let (from, to, flag) = (mv::from(m), mv::to(m), mv::flag(m));
        let us = self.side;
        let piece = self.mailbox[from];
        let captured = match flag {
            mv::EP_CAPTURE => (6 * (us ^ 1) + PAWN) as u8,
            _ => self.mailbox[to],
        };
        self.history.push(Undo {
            mv: m,
            captured,
            castling: self.castling,
            ep: self.ep,
            halfmove: self.halfmove,
            hash: self.hash,
        });

        if self.ep != NO_SQ {
            self.hash ^= t.z_ep[self.ep as usize % 8];
            self.ep = NO_SQ;
        }

        if flag == mv::EP_CAPTURE {
            self.remove(if us == WHITE { to - 8 } else { to + 8 });
        } else if captured != NONE {
            self.remove(to);
        }
        self.remove(from);
        if mv::is_promo(m) {
            self.put((us * 6 + mv::promo_kind(m)) as u8, to);
        } else {
            self.put(piece, to);
        }

        match flag {
            mv::KING_CASTLE => {
                let r = self.remove(to + 1);
                self.put(r, to - 1);
            }
            mv::QUEEN_CASTLE => {
                let r = self.remove(to - 2);
                self.put(r, to + 1);
            }
            mv::DOUBLE_PUSH => {
                // Only record the square if a pawn can actually take there, so
                // repeated positions hash the same.
                let ep = (from + to) / 2;
                if t.pawn[us][ep] & self.piece_bb(us ^ 1, PAWN) != 0 {
                    self.ep = ep as u8;
                    self.hash ^= t.z_ep[ep % 8];
                }
            }
            _ => {}
        }

        let rights = self.castling & CASTLE_MASK[from] & CASTLE_MASK[to];
        if rights != self.castling {
            self.hash ^= t.z_castle[self.castling as usize] ^ t.z_castle[rights as usize];
            self.castling = rights;
        }

        if piece as usize % 6 == PAWN || captured != NONE {
            self.halfmove = 0;
        } else {
            self.halfmove += 1;
        }
        if us == BLACK {
            self.fullmove += 1;
        }
        self.side ^= 1;
        self.hash ^= t.z_side;

        if self.attacked(self.king_sq(us), us ^ 1) {
            self.unmake();
            return false;
        }
        true
    }

    pub fn unmake(&mut self) {
        let u = self.history.pop().expect("unmake with empty history");
        self.side ^= 1;
        let us = self.side;
        if us == BLACK {
            self.fullmove -= 1;
        }
        let m = u.mv;
        if m != 0 {
            let (from, to, flag) = (mv::from(m), mv::to(m), mv::flag(m));
            let moved = self.remove(to);
            let piece = if mv::is_promo(m) { (us * 6 + PAWN) as u8 } else { moved };
            self.put(piece, from);
            match flag {
                mv::EP_CAPTURE => self.put(u.captured, if us == WHITE { to - 8 } else { to + 8 }),
                mv::KING_CASTLE => {
                    let r = self.remove(to - 1);
                    self.put(r, to + 1);
                }
                mv::QUEEN_CASTLE => {
                    let r = self.remove(to + 1);
                    self.put(r, to - 2);
                }
                _ => {
                    if u.captured != NONE {
                        self.put(u.captured, to);
                    }
                }
            }
        }
        self.castling = u.castling;
        self.ep = u.ep;
        self.halfmove = u.halfmove;
        self.hash = u.hash;
    }

    /// Passes the turn (for null-move pruning). Resets the fifty-move counter
    /// so repetition checks don't look back across it.
    pub fn make_null(&mut self) {
        let t = tables();
        self.history.push(Undo {
            mv: 0,
            captured: NONE,
            castling: self.castling,
            ep: self.ep,
            halfmove: self.halfmove,
            hash: self.hash,
        });
        if self.ep != NO_SQ {
            self.hash ^= t.z_ep[self.ep as usize % 8];
            self.ep = NO_SQ;
        }
        self.halfmove = 0;
        if self.side == BLACK {
            self.fullmove += 1;
        }
        self.side ^= 1;
        self.hash ^= t.z_side;
    }

    pub fn unmake_null(&mut self) {
        self.unmake();
    }

    pub fn legal_moves(&mut self) -> MoveList {
        let mut pseudo = MoveList::new();
        self.generate(&mut pseudo, false);
        let mut legal = MoveList::new();
        for &m in pseudo.as_slice() {
            if self.make(m) {
                self.unmake();
                legal.push(m);
            }
        }
        legal
    }

    /// Finds the legal move for a UCI string like `e2e4` or `e7e8q`.
    pub fn parse_uci(&mut self, s: &str) -> Option<u16> {
        let s = s.trim();
        if s.len() < 4 || s.len() > 5 {
            return None;
        }
        let from = parse_square(s.get(0..2)?)?;
        let to = parse_square(s.get(2..4)?)?;
        let promo = s.as_bytes().get(4).copied();
        self.legal_moves().as_slice().iter().copied().find(|&m| {
            mv::from(m) == from
                && mv::to(m) == to
                && match promo {
                    None => !mv::is_promo(m),
                    Some(c) => mv::is_promo(m) && b"nbrq"[mv::promo_kind(m) - 1] == c.to_ascii_lowercase(),
                }
        })
    }

    /// How many earlier positions, with the same side to move, equal this one.
    /// Stops at the last irreversible move.
    pub fn repetitions(&self) -> usize {
        let n = self.history.len();
        let limit = (self.halfmove as usize).min(n);
        (4..=limit)
            .step_by(2)
            .filter(|&i| self.history[n - i].hash == self.hash)
            .count()
    }

    pub fn insufficient_material(&self) -> bool {
        let heavy = |c| self.piece_bb(c, PAWN) | self.piece_bb(c, ROOK) | self.piece_bb(c, QUEEN);
        if heavy(WHITE) | heavy(BLACK) != 0 {
            return false;
        }
        let knights = self.pieces[KNIGHT] | self.pieces[6 + KNIGHT];
        let bishops = self.pieces[BISHOP] | self.pieces[6 + BISHOP];
        let minors = (knights | bishops).count_ones();
        if minors <= 1 {
            return true;
        }
        // Only bishops, all on squares of one colour.
        const LIGHT: u64 = 0x55AA_55AA_55AA_55AA;
        knights == 0 && (bishops & LIGHT == 0 || bishops & !LIGHT == 0)
    }

    /// Draws the search treats as final: a single repetition, fifty moves, or
    /// no mating material.
    pub fn is_search_draw(&self) -> bool {
        self.halfmove >= 100 || self.insufficient_material() || self.repetitions() >= 1
    }

    pub fn has_non_pawn_material(&self, color: usize) -> bool {
        (self.piece_bb(color, KNIGHT)
            | self.piece_bb(color, BISHOP)
            | self.piece_bb(color, ROOK)
            | self.piece_bb(color, QUEEN))
            != 0
    }

    pub fn ply_count(&self) -> usize {
        self.history.len()
    }

    /// Moves played since the position was loaded, oldest first.
    pub fn moves_played(&self) -> Vec<u16> {
        self.history.iter().map(|u| u.mv).collect()
    }

    pub fn last_move(&self) -> Option<u16> {
        self.history.last().map(|u| u.mv).filter(|&m| m != 0)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Playing,
    Checkmate,
    Stalemate,
    Repetition,
    FiftyMoves,
    Insufficient,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Playing => "playing",
            Status::Checkmate => "checkmate",
            Status::Stalemate => "stalemate",
            Status::Repetition => "repetition",
            Status::FiftyMoves => "fifty-moves",
            Status::Insufficient => "insufficient-material",
        }
    }
}

impl Board {
    /// The game result under the rules: mate, stalemate, threefold
    /// repetition, the fifty-move rule, or insufficient material.
    pub fn status(&mut self) -> Status {
        if self.legal_moves().len == 0 {
            return if self.in_check() {
                Status::Checkmate
            } else {
                Status::Stalemate
            };
        }
        if self.repetitions() >= 2 {
            Status::Repetition
        } else if self.halfmove >= 100 {
            Status::FiftyMoves
        } else if self.insufficient_material() {
            Status::Insufficient
        } else {
            Status::Playing
        }
    }

    pub fn perft(&mut self, depth: u32) -> u64 {
        if depth == 0 {
            return 1;
        }
        let mut list = MoveList::new();
        self.generate(&mut list, false);
        let mut nodes = 0;
        for &m in list.as_slice() {
            if self.make(m) {
                nodes += if depth == 1 { 1 } else { self.perft(depth - 1) };
                self.unmake();
            }
        }
        nodes
    }
}
