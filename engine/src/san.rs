//! Standard algebraic notation for a legal move in the current position.

use crate::board::{mv, square_name, Board, KING, PAWN};

pub fn to_san(b: &mut Board, m: u16) -> String {
    let (from, to, flag) = (mv::from(m), mv::to(m), mv::flag(m));
    let mut s = String::with_capacity(8);
    let kind = b.mailbox[from] as usize % 6;

    if flag == mv::KING_CASTLE {
        s.push_str("O-O");
    } else if flag == mv::QUEEN_CASTLE {
        s.push_str("O-O-O");
    } else {
        if kind == PAWN {
            if mv::is_capture(m) {
                s.push((b'a' + (from % 8) as u8) as char);
            }
        } else {
            s.push(b"PNBRQK"[kind] as char);
            if kind != KING {
                // Other pieces of the same kind that can also reach `to`.
                let rivals: Vec<usize> = b
                    .legal_moves()
                    .as_slice()
                    .iter()
                    .filter(|&&o| mv::to(o) == to && mv::from(o) != from && b.mailbox[mv::from(o)] == b.mailbox[from])
                    .map(|&o| mv::from(o))
                    .collect();
                if !rivals.is_empty() {
                    let file = (b'a' + (from % 8) as u8) as char;
                    let rank = (b'1' + (from / 8) as u8) as char;
                    if rivals.iter().all(|&r| r % 8 != from % 8) {
                        s.push(file);
                    } else if rivals.iter().all(|&r| r / 8 != from / 8) {
                        s.push(rank);
                    } else {
                        s.push(file);
                        s.push(rank);
                    }
                }
            }
        }
        if mv::is_capture(m) {
            s.push('x');
        }
        s.push_str(&square_name(to));
        if mv::is_promo(m) {
            s.push('=');
            s.push(b"NBRQ"[mv::promo_kind(m) - 1] as char);
        }
    }

    if b.make(m) {
        if b.in_check() {
            s.push(if b.legal_moves().len == 0 { '#' } else { '+' });
        }
        b.unmake();
    }
    s
}

/// SAN for a line of moves played from the current position. The board is
/// left as it was.
pub fn line_to_san(b: &mut Board, line: &[u16]) -> Vec<String> {
    let mut out = Vec::with_capacity(line.len());
    let mut played = 0;
    for &m in line {
        let san = to_san(b, m);
        if !b.make(m) {
            break;
        }
        out.push(san);
        played += 1;
    }
    for _ in 0..played {
        b.unmake();
    }
    out
}
