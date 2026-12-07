//! A plain C ABI for the browser, so the build needs only cargo.
//!
//! Strings go in through a fixed input buffer (`input_ptr`, then a call
//! with the byte length) and come out through an output buffer
//! (`output_ptr` / `output_len`). Search progress is streamed to the host
//! through the imported `env.info(ptr, len)` as JSON, one object per depth.

use std::cell::RefCell;
use std::fmt::Write;

use crate::board::{move_to_uci, Board, WHITE};
use crate::san::{line_to_san, to_san};
use crate::search::{Info, Limits, Searcher};

#[link(wasm_import_module = "env")]
extern "C" {
    fn info(ptr: *const u8, len: usize);
}

const INPUT_SIZE: usize = 4096;
static mut INPUT: [u8; INPUT_SIZE] = [0; INPUT_SIZE];

struct Game {
    board: Board,
    /// (uci, san) of every move since the position was loaded.
    moves: Vec<(String, String)>,
    searcher: Searcher,
    output: String,
}

thread_local! {
    static GAME: RefCell<Game> = RefCell::new(Game {
        board: Board::startpos(),
        moves: Vec::new(),
        searcher: Searcher::new(16),
        output: String::new(),
    });
}

fn input(len: usize) -> String {
    let len = len.min(INPUT_SIZE);
    // SAFETY: single-threaded; the host writes the buffer between calls only.
    let bytes = unsafe { std::slice::from_raw_parts((&raw const INPUT).cast::<u8>(), len) };
    String::from_utf8_lossy(bytes).into_owned()
}

fn with_game<R>(f: impl FnOnce(&mut Game) -> R) -> R {
    GAME.with(|g| f(&mut g.borrow_mut()))
}

fn json_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn json_str_array<'a>(out: &mut String, items: impl Iterator<Item = &'a str>) {
    out.push('[');
    for (i, s) in items.enumerate() {
        if i > 0 {
            out.push(',');
        }
        json_str(out, s);
    }
    out.push(']');
}

fn info_json(info: &Info, b: &mut Board) -> String {
    let mut out = String::with_capacity(256);
    let _ = write!(out, "{{\"depth\":{},\"line\":{},\"score\":", info.depth, info.line);
    match info.mate_in() {
        Some(n) => {
            let _ = write!(out, "{{\"mate\":{n}}}");
        }
        None => {
            let _ = write!(out, "{{\"cp\":{}}}", info.score);
        }
    }
    let _ = write!(
        out,
        ",\"nodes\":{},\"nps\":{},\"time\":{:.0},\"pv\":",
        info.nodes,
        info.nps(),
        info.time_ms
    );
    let uci: Vec<String> = info.pv.iter().map(|&m| move_to_uci(m)).collect();
    json_str_array(&mut out, uci.iter().map(String::as_str));
    out.push_str(",\"san\":");
    let san = line_to_san(b, &info.pv);
    json_str_array(&mut out, san.iter().map(String::as_str));
    out.push('}');
    out
}

fn set_output(g: &mut Game, s: String) -> usize {
    g.output = s;
    g.output.len()
}

/// Where the host writes string arguments.
#[no_mangle]
pub extern "C" fn input_ptr() -> *mut u8 {
    (&raw mut INPUT).cast()
}

#[no_mangle]
pub extern "C" fn output_ptr() -> *const u8 {
    with_game(|g| g.output.as_ptr())
}

#[no_mangle]
pub extern "C" fn output_len() -> usize {
    with_game(|g| g.output.len())
}

/// Start position, empty history, cleared hash table.
#[no_mangle]
pub extern "C" fn new_game() {
    with_game(|g| {
        g.board = Board::startpos();
        g.moves.clear();
        g.searcher.clear();
    })
}

/// Loads the FEN in the input buffer. Returns 1 on success, 0 if invalid.
#[no_mangle]
pub extern "C" fn load_fen(len: usize) -> i32 {
    let fen = input(len);
    with_game(|g| match Board::from_fen(&fen) {
        Ok(b) => {
            g.board = b;
            g.moves.clear();
            1
        }
        Err(_) => 0,
    })
}

/// Plays the UCI move in the input buffer. Returns 1 if it was legal.
#[no_mangle]
pub extern "C" fn play(len: usize) -> i32 {
    let uci = input(len);
    with_game(|g| match g.board.parse_uci(&uci) {
        Some(m) => {
            let san = to_san(&mut g.board, m);
            g.board.make(m);
            g.moves.push((move_to_uci(m), san));
            1
        }
        None => 0,
    })
}

/// Takes back the last move. Returns 0 if there was none.
#[no_mangle]
pub extern "C" fn undo() -> i32 {
    with_game(|g| {
        if g.moves.pop().is_some() {
            g.board.unmake();
            1
        } else {
            0
        }
    })
}

/// Writes the position as JSON to the output buffer and returns its length:
/// `{fen, turn, check, status, moves: [{uci, san}], history: [{uci, san}]}`.
#[no_mangle]
pub extern "C" fn state() -> usize {
    with_game(|g| {
        let b = &mut g.board;
        let mut out = String::with_capacity(2048);
        out.push_str("{\"fen\":");
        json_str(&mut out, &b.to_fen());
        let _ = write!(
            out,
            ",\"turn\":\"{}\",\"check\":{},\"status\":\"{}\",\"moves\":[",
            if b.side == WHITE { 'w' } else { 'b' },
            b.in_check(),
            b.status().as_str()
        );
        for (i, &m) in b.legal_moves().as_slice().iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"uci\":");
            json_str(&mut out, &move_to_uci(m));
            out.push_str(",\"san\":");
            json_str(&mut out, &to_san(b, m));
            out.push('}');
        }
        out.push_str("],\"history\":[");
        for (i, (uci, san)) in g.moves.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"uci\":");
            json_str(&mut out, uci);
            out.push_str(",\"san\":");
            json_str(&mut out, san);
            out.push('}');
        }
        out.push_str("]}");
        set_output(g, out)
    })
}

/// Thinks for up to `ms` milliseconds (or to `max_depth`; `ms <= 0` means no
/// time limit), finding the best `lines` lines (MultiPV). Each line of each
/// completed depth goes to `env.info` as JSON, best first. The result,
/// `{best, san, score, depth}`, goes to the output buffer; returns its length.
#[no_mangle]
pub extern "C" fn search(ms: f64, max_depth: i32, lines: u32) -> usize {
    with_game(|g| {
        let limits = Limits {
            time_ms: if ms > 0.0 { Some(ms) } else { None },
            depth: if max_depth > 0 { max_depth } else { 64 },
            lines: lines.clamp(1, 8) as usize,
        };
        let mut last = (0, 0);
        let (best, score) = g.searcher.search(&mut g.board, &limits, |i, b| {
            last = (i.depth, i.nodes);
            let json = info_json(i, b);
            // SAFETY: the host copies the bytes out before returning.
            unsafe { info(json.as_ptr(), json.len()) };
        });
        let mut out = String::with_capacity(64);
        out.push_str("{\"best\":");
        if best == 0 {
            out.push_str("null,\"san\":null");
        } else {
            json_str(&mut out, &move_to_uci(best));
            out.push_str(",\"san\":");
            json_str(&mut out, &to_san(&mut g.board, best));
        }
        let _ = write!(out, ",\"score\":{score},\"depth\":{}}}", last.0);
        set_output(g, out)
    })
}

/// Counts leaf nodes of the legal move tree from the current position.
#[no_mangle]
pub extern "C" fn perft(depth: u32) -> f64 {
    with_game(|g| g.board.perft(depth) as f64)
}
