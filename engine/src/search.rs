//! Iterative-deepening PVS search with a transposition table, quiescence,
//! null-move pruning, reverse futility pruning and late-move reductions.
//! It can return several best lines (MultiPV) for analysis.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::board::{mv, Board, MoveList, PAWN};
use crate::clock::now_ms;
use crate::eval::{evaluate, piece_value};

pub const INF: i32 = 32000;
pub const MATE: i32 = 31000;
/// Scores beyond this are "mate in n".
pub const MATE_BOUND: i32 = MATE - 512;
pub const MAX_PLY: usize = 128;

const BOUND_EXACT: u8 = 1;
const BOUND_LOWER: u8 = 2;
const BOUND_UPPER: u8 = 3;

#[derive(Clone, Copy, Default)]
struct TtEntry {
    key: u64,
    mv: u16,
    score: i16,
    depth: i8,
    bound: u8,
}

pub struct Limits {
    /// Wall-clock budget in milliseconds; `None` searches to `depth`.
    pub time_ms: Option<f64>,
    pub depth: i32,
    /// How many best lines to find (MultiPV). 1 for play; more costs time.
    pub lines: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            time_ms: None,
            depth: 64,
            lines: 1,
        }
    }
}

/// One line of a completed iteration. With several lines, each depth
/// reports them best first, numbered from 1 in `line`.
pub struct Info {
    pub depth: i32,
    pub line: usize,
    /// Centipawns (or a mate score) from the side to move's point of view.
    pub score: i32,
    pub nodes: u64,
    pub time_ms: f64,
    pub pv: Vec<u16>,
}

impl Info {
    /// Mate in this many moves (negative when the side to move is mated).
    pub fn mate_in(&self) -> Option<i32> {
        if self.score >= MATE_BOUND {
            Some((MATE - self.score + 1) / 2)
        } else if self.score <= -MATE_BOUND {
            Some(-(MATE + self.score) / 2)
        } else {
            None
        }
    }

    pub fn nps(&self) -> u64 {
        (self.nodes as f64 * 1000.0 / self.time_ms.max(1.0)) as u64
    }
}

pub struct Searcher {
    tt: Vec<TtEntry>,
    killers: [[u16; 2]; MAX_PLY],
    history: [[i32; 64]; 12],
    pv: Box<[[u16; MAX_PLY]; MAX_PLY]>,
    pv_len: [usize; MAX_PLY],
    lmr: [[u8; 64]; 64],
    pub nodes: u64,
    deadline: f64,
    can_stop: bool,
    stopped: bool,
    /// Set from another thread to stop the search (UCI `stop`).
    pub stop_signal: Option<Arc<AtomicBool>>,
    /// Root moves already reported at this depth, skipped when searching for
    /// the next line.
    excluded: Vec<u16>,
}

impl Searcher {
    /// A searcher with a transposition table of about `tt_mb` megabytes.
    pub fn new(tt_mb: usize) -> Self {
        let wanted = (tt_mb * 1024 * 1024 / std::mem::size_of::<TtEntry>()).max(1024);
        // Largest power of two that fits, so a slot is `key & (len - 1)`.
        let entries = 1usize << (usize::BITS - 1 - wanted.leading_zeros());
        let mut lmr = [[0u8; 64]; 64];
        for (d, row) in lmr.iter_mut().enumerate().skip(1) {
            for (m, r) in row.iter_mut().enumerate().skip(1) {
                *r = (0.75 + (d as f64).ln() * (m as f64).ln() / 2.25) as u8;
            }
        }
        Searcher {
            tt: vec![TtEntry::default(); entries],
            killers: [[0; 2]; MAX_PLY],
            history: [[0; 64]; 12],
            pv: Box::new([[0; MAX_PLY]; MAX_PLY]),
            pv_len: [0; MAX_PLY],
            lmr,
            nodes: 0,
            deadline: f64::INFINITY,
            can_stop: false,
            stopped: false,
            stop_signal: None,
            excluded: Vec::new(),
        }
    }

    /// Forget everything learned (new game).
    pub fn clear(&mut self) {
        self.tt.iter_mut().for_each(|e| *e = TtEntry::default());
        self.history = [[0; 64]; 12];
        self.killers = [[0; 2]; MAX_PLY];
    }

    /// Searches `b` and returns the best move of the last completed depth
    /// with its score. `on_info` gets each completed iteration.
    pub fn search(&mut self, b: &mut Board, limits: &Limits, mut on_info: impl FnMut(&Info, &mut Board)) -> (u16, i32) {
        let start = now_ms();
        self.deadline = limits.time_ms.map_or(f64::INFINITY, |t| start + t);
        self.nodes = 0;
        self.stopped = false;
        self.can_stop = false;
        self.killers = [[0; 2]; MAX_PLY];
        for row in self.history.iter_mut() {
            row.iter_mut().for_each(|h| *h /= 2);
        }

        let root = b.legal_moves();
        if root.len == 0 {
            return (0, if b.in_check() { -MATE } else { 0 });
        }
        let (mut best, mut best_score) = (root.moves[0], 0);
        let lines = limits.lines.clamp(1, root.len);

        for depth in 1..=limits.depth.clamp(1, MAX_PLY as i32 - 1) {
            // Line k is the best root move after excluding lines 1..k.
            self.excluded.clear();
            let mut found: Vec<(i32, Vec<u16>)> = Vec::with_capacity(lines);
            while found.len() < lines {
                let score = self.negamax(b, depth, -INF, INF, 0, false);
                if self.stopped || self.pv_len[0] == 0 {
                    break;
                }
                let pv = self.pv[0][..self.pv_len[0]].to_vec();
                self.excluded.push(pv[0]);
                found.push((score, pv));
            }
            self.excluded.clear();
            // A depth stopped part-way is dropped whole, so every reported
            // line is from the same depth.
            if self.stopped || found.is_empty() {
                break;
            }
            // Search instability can leave a later line scoring higher.
            found.sort_by_key(|(score, _)| -score);
            best = found[0].1[0];
            best_score = found[0].0;
            let elapsed = now_ms() - start;
            let mut best_mate = None;
            for (i, (score, pv)) in found.into_iter().enumerate() {
                let info = Info {
                    depth,
                    line: i + 1,
                    score,
                    nodes: self.nodes,
                    time_ms: elapsed,
                    pv,
                };
                if i == 0 {
                    best_mate = info.mate_in();
                }
                on_info(&info, b);
            }
            // The first iteration always finishes so there is a move to play.
            self.can_stop = true;
            if let Some(t) = limits.time_ms {
                // The next iteration takes several times longer; don't start
                // one we can't finish.
                if elapsed > t * 0.5 {
                    break;
                }
            }
            if let Some(n) = best_mate {
                if depth > 2 * n.abs() {
                    break;
                }
            }
            if root.len == 1 && limits.time_ms.is_some() {
                break;
            }
        }
        (best, best_score)
    }

    #[inline]
    fn check_time(&mut self) {
        if self.nodes & 2047 == 0 && self.can_stop {
            let signalled = self.stop_signal.as_ref().is_some_and(|s| s.load(Ordering::Relaxed));
            if signalled || now_ms() >= self.deadline {
                self.stopped = true;
            }
        }
    }

    fn tt_slot(&self, key: u64) -> usize {
        key as usize & (self.tt.len() - 1)
    }

    fn score_order(&self, b: &Board, list: &MoveList, scores: &mut [i32; 256], tt_move: u16, ply: usize) {
        for (score, &m) in scores.iter_mut().zip(list.as_slice()) {
            *score = if m == tt_move {
                1_000_000
            } else if mv::is_capture(m) {
                let victim = if mv::flag(m) == mv::EP_CAPTURE {
                    PAWN
                } else {
                    b.mailbox[mv::to(m)] as usize % 6
                };
                let attacker = b.mailbox[mv::from(m)] as usize % 6;
                100_000 + piece_value(victim) * 10 - attacker as i32 + if mv::is_promo(m) { 5_000 } else { 0 }
            } else if mv::is_promo(m) {
                if mv::promo_kind(m) == 4 {
                    90_000
                } else {
                    -10_000
                }
            } else if m == self.killers[ply][0] {
                80_000
            } else if m == self.killers[ply][1] {
                79_000
            } else {
                self.history[b.mailbox[mv::from(m)] as usize][mv::to(m)]
            };
        }
    }

    #[inline]
    fn pick(list: &mut MoveList, scores: &mut [i32; 256], i: usize) -> u16 {
        let mut best = i;
        for j in i + 1..list.len {
            if scores[j] > scores[best] {
                best = j;
            }
        }
        list.moves.swap(i, best);
        scores.swap(i, best);
        list.moves[i]
    }

    fn update_pv(&mut self, ply: usize, m: u16) {
        self.pv[ply][ply] = m;
        let child_len = self.pv_len[ply + 1].max(ply + 1);
        for j in ply + 1..child_len {
            self.pv[ply][j] = self.pv[ply + 1][j];
        }
        self.pv_len[ply] = child_len;
    }

    fn negamax(
        &mut self,
        b: &mut Board,
        mut depth: i32,
        mut alpha: i32,
        mut beta: i32,
        ply: usize,
        can_null: bool,
    ) -> i32 {
        self.pv_len[ply] = ply;
        let pv_node = beta - alpha > 1;
        if ply > 0 {
            if b.is_search_draw() {
                return 0;
            }
            if ply >= MAX_PLY - 2 {
                return evaluate(b);
            }
            // Mate distance pruning: no line from here beats a shorter mate.
            alpha = alpha.max(-MATE + ply as i32);
            beta = beta.min(MATE - ply as i32 - 1);
            if alpha >= beta {
                return alpha;
            }
        }
        let in_check = b.in_check();
        if in_check {
            depth += 1;
        }
        if depth <= 0 {
            return self.qsearch(b, alpha, beta, ply);
        }
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }

        let key = b.hash;
        let slot = self.tt_slot(key);
        let entry = self.tt[slot];
        let mut tt_move = 0;
        if entry.bound != 0 && entry.key == key {
            tt_move = entry.mv;
            if !pv_node && entry.depth as i32 >= depth {
                let s = score_from_tt(entry.score as i32, ply);
                match entry.bound {
                    BOUND_EXACT => return s,
                    BOUND_LOWER if s >= beta => return s,
                    BOUND_UPPER if s <= alpha => return s,
                    _ => {}
                }
            }
        }

        if !pv_node && !in_check {
            let static_eval = evaluate(b);
            // Reverse futility: far enough above beta that a shallow search
            // won't bring it back down.
            if depth <= 6 && beta.abs() < MATE_BOUND && static_eval - 80 * depth >= beta {
                return static_eval;
            }
            // Null move: if passing still fails high, a real move will too.
            if can_null && depth >= 3 && static_eval >= beta && b.has_non_pawn_material(b.side) {
                let r = 3 + depth / 6;
                b.make_null();
                let s = -self.negamax(b, depth - 1 - r, -beta, -beta + 1, ply + 1, false);
                b.unmake_null();
                if self.stopped {
                    return 0;
                }
                if s >= beta {
                    return if s >= MATE_BOUND { beta } else { s };
                }
            }
        }

        let mut list = MoveList::new();
        b.generate(&mut list, false);
        let mut scores = [0i32; 256];
        self.score_order(b, &list, &mut scores, tt_move, ply);

        let (mut best, mut best_move, mut legal) = (-INF, 0u16, 0);
        let alpha_orig = alpha;
        for i in 0..list.len {
            let m = Self::pick(&mut list, &mut scores, i);
            if ply == 0 && self.excluded.contains(&m) {
                continue;
            }
            let mover = b.mailbox[mv::from(m)] as usize;
            if !b.make(m) {
                continue;
            }
            legal += 1;
            let quiet = !mv::is_capture(m) && !mv::is_promo(m);
            let gives_check = b.in_check();

            let mut score;
            if legal == 1 {
                score = -self.negamax(b, depth - 1, -beta, -alpha, ply + 1, true);
            } else {
                let mut r = 0;
                if depth >= 3 && legal > 3 && quiet && !in_check && !gives_check {
                    r = self.lmr[depth.min(63) as usize][legal.min(63)] as i32;
                    if pv_node {
                        r -= 1;
                    }
                    if m == self.killers[ply][0] || m == self.killers[ply][1] {
                        r -= 1;
                    }
                    r = r.clamp(0, depth - 2);
                }
                score = -self.negamax(b, depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
                if score > alpha && r > 0 {
                    score = -self.negamax(b, depth - 1, -alpha - 1, -alpha, ply + 1, true);
                }
                if score > alpha && score < beta {
                    score = -self.negamax(b, depth - 1, -beta, -alpha, ply + 1, true);
                }
            }
            b.unmake();
            if self.stopped {
                return 0;
            }

            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    best_move = m;
                    self.update_pv(ply, m);
                    if score >= beta {
                        if quiet {
                            if self.killers[ply][0] != m {
                                self.killers[ply][1] = self.killers[ply][0];
                                self.killers[ply][0] = m;
                            }
                            let h = &mut self.history[mover][mv::to(m)];
                            *h = (*h + depth * depth).min(60_000);
                        }
                        break;
                    }
                }
            }
        }

        if legal == 0 {
            return if in_check { -MATE + ply as i32 } else { 0 };
        }

        let bound = if best >= beta {
            BOUND_LOWER
        } else if alpha > alpha_orig {
            BOUND_EXACT
        } else {
            BOUND_UPPER
        };
        // A root search with moves excluded didn't see the whole position.
        let partial = ply == 0 && !self.excluded.is_empty();
        if !partial && (entry.key != key || depth >= entry.depth as i32 - 2 || bound == BOUND_EXACT) {
            self.tt[slot] = TtEntry {
                key,
                mv: if best_move != 0 { best_move } else { tt_move },
                score: score_to_tt(best, ply) as i16,
                depth: depth as i8,
                bound,
            };
        }
        best
    }

    fn qsearch(&mut self, b: &mut Board, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        self.pv_len[ply] = ply;
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }
        let stand_pat = evaluate(b);
        if ply >= MAX_PLY - 2 || stand_pat >= beta {
            return stand_pat;
        }
        alpha = alpha.max(stand_pat);

        let mut list = MoveList::new();
        b.generate(&mut list, true);
        let mut scores = [0i32; 256];
        self.score_order(b, &list, &mut scores, 0, ply);
        let mut best = stand_pat;
        for i in 0..list.len {
            let m = Self::pick(&mut list, &mut scores, i);
            if !b.make(m) {
                continue;
            }
            let score = -self.qsearch(b, -beta, -alpha, ply + 1);
            b.unmake();
            if self.stopped {
                return 0;
            }
            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    self.update_pv(ply, m);
                    if score >= beta {
                        break;
                    }
                }
            }
        }
        best
    }
}

fn score_to_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND {
        s + ply as i32
    } else if s <= -MATE_BOUND {
        s - ply as i32
    } else {
        s
    }
}

fn score_from_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND {
        s - ply as i32
    } else if s <= -MATE_BOUND {
        s + ply as i32
    } else {
        s
    }
}
