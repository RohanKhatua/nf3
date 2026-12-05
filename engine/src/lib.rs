//! nf3: a bitboard chess engine. The same crate builds the native UCI binary
//! (`src/bin/uci.rs`) and a WebAssembly module for the browser (`wasm.rs`).

pub mod board;
pub mod clock;
pub mod eval;
pub mod san;
pub mod search;
pub mod tables;

#[cfg(target_arch = "wasm32")]
mod wasm;

pub use board::{Board, Status, START_FEN};
pub use search::{Info, Limits, Searcher};
