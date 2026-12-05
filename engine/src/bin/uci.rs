//! UCI front end, so nf3 runs in any chess GUI or lichess-bot.
//!
//! Besides the standard commands it understands `perft <depth>` and `d`
//! (print the FEN), which are handy from a terminal.

use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Instant;

use nf3::board::{move_to_uci, WHITE};
use nf3::{Board, Info, Limits, Searcher};

const TT_MB: usize = 64;

fn info_line(info: &Info) -> String {
    let score = match info.mate_in() {
        Some(n) => format!("mate {n}"),
        None => format!("cp {}", info.score),
    };
    let pv: Vec<String> = info.pv.iter().map(|&m| move_to_uci(m)).collect();
    format!(
        "info depth {} score {} nodes {} nps {} time {} pv {}",
        info.depth,
        score,
        info.nodes,
        info.nps(),
        info.time_ms as u64,
        pv.join(" ")
    )
}

fn parse_position(args: &[&str]) -> Option<Board> {
    let moves_at = args.iter().position(|&a| a == "moves");
    let setup = &args[..moves_at.unwrap_or(args.len())];
    let mut board = match setup.first() {
        Some(&"startpos") => Board::startpos(),
        Some(&"fen") => Board::from_fen(&setup[1..].join(" ")).ok()?,
        _ => return None,
    };
    if let Some(i) = moves_at {
        for u in &args[i + 1..] {
            let m = board.parse_uci(u)?;
            board.make(m);
        }
    }
    Some(board)
}

/// Time to spend on this move from the `go` arguments.
fn limits(args: &[&str], side: usize) -> Limits {
    let get = |name: &str| -> Option<f64> {
        args.iter()
            .position(|&a| a == name)
            .and_then(|i| args.get(i + 1))
            .and_then(|v| v.parse().ok())
    };
    let depth = get("depth").map_or(64, |d| d as i32);
    let (time, inc) = if side == WHITE {
        (get("wtime"), get("winc"))
    } else {
        (get("btime"), get("binc"))
    };
    let time_ms = if args.contains(&"infinite") {
        None
    } else if let Some(mt) = get("movetime") {
        Some((mt - 20.0).max(1.0))
    } else if let Some(t) = time {
        let moves_to_go = get("movestogo").unwrap_or(30.0).max(1.0);
        let budget = t / moves_to_go + inc.unwrap_or(0.0) * 0.75;
        Some(budget.min(t * 0.5 - 30.0).max(1.0))
    } else if get("depth").is_some() {
        None
    } else {
        Some(1000.0)
    };
    Limits { time_ms, depth }
}

struct Running {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<Searcher>,
}

fn main() {
    let mut board = Board::startpos();
    let mut searcher = Some(Searcher::new(TT_MB));
    let mut running: Option<Running> = None;
    let stdin = io::stdin();

    // Waits for a running search and takes the searcher back.
    let finish = |running: &mut Option<Running>, searcher: &mut Option<Searcher>, stop: bool| {
        if let Some(r) = running.take() {
            if stop {
                r.stop.store(true, Ordering::Relaxed);
            }
            *searcher = Some(r.handle.join().expect("search thread"));
        }
    };

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let args: Vec<&str> = line.split_whitespace().collect();
        let Some(&cmd) = args.first() else { continue };
        match cmd {
            "uci" => {
                println!("id name nf3 {}", env!("CARGO_PKG_VERSION"));
                println!("id author Rohan Khatua");
                println!("uciok");
            }
            "isready" => println!("readyok"),
            "ucinewgame" => {
                finish(&mut running, &mut searcher, true);
                board = Board::startpos();
                if let Some(s) = searcher.as_mut() {
                    s.clear();
                }
            }
            "position" => {
                finish(&mut running, &mut searcher, true);
                match parse_position(&args[1..]) {
                    Some(b) => board = b,
                    None => println!("info string invalid position: {line}"),
                }
            }
            "go" => {
                finish(&mut running, &mut searcher, true);
                let mut s = searcher.take().expect("searcher");
                let stop = Arc::new(AtomicBool::new(false));
                s.stop_signal = Some(stop.clone());
                let lim = limits(&args[1..], board.side);
                let mut b = board.clone();
                let handle = std::thread::spawn(move || {
                    let (best, _) = s.search(&mut b, &lim, |info, _| {
                        println!("{}", info_line(info));
                        let _ = io::stdout().flush();
                    });
                    println!("bestmove {}", if best == 0 { "0000".into() } else { move_to_uci(best) });
                    let _ = io::stdout().flush();
                    s
                });
                running = Some(Running { stop, handle });
            }
            "stop" => finish(&mut running, &mut searcher, true),
            "quit" => {
                finish(&mut running, &mut searcher, true);
                break;
            }
            "d" => println!("{}", board.to_fen()),
            "perft" => {
                let depth = args.get(1).and_then(|d| d.parse().ok()).unwrap_or(5);
                let t = Instant::now();
                let nodes = board.perft(depth);
                let secs = t.elapsed().as_secs_f64();
                println!(
                    "perft {depth}: {nodes} nodes in {:.0} ms ({:.1} Mnps)",
                    secs * 1000.0,
                    nodes as f64 / secs / 1e6
                );
            }
            _ => println!("info string unknown command: {cmd}"),
        }
        let _ = io::stdout().flush();
    }
    finish(&mut running, &mut searcher, true);
}
