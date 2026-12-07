//! FEN, SAN, game-end rules and search.

use nf3::board::move_to_uci;
use nf3::san::{line_to_san, to_san};
use nf3::{Board, Limits, Searcher, Status, START_FEN};

fn san(fen: &str, uci: &str) -> String {
    let mut b = Board::from_fen(fen).unwrap();
    let m = b
        .parse_uci(uci)
        .unwrap_or_else(|| panic!("{uci} is not legal in {fen}"));
    to_san(&mut b, m)
}

fn play(b: &mut Board, moves: &str) {
    for u in moves.split_whitespace() {
        let m = b.parse_uci(u).unwrap_or_else(|| panic!("{u} is not legal"));
        assert!(b.make(m));
    }
}

#[test]
fn fen_round_trips() {
    for fen in [
        START_FEN,
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
        "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3",
    ] {
        assert_eq!(Board::from_fen(fen).unwrap().to_fen(), fen);
    }
    assert!(Board::from_fen("not a fen").is_err());
    assert!(Board::from_fen("8/8/8/8/8/8/8/8 w - - 0 1").is_err());
}

#[test]
fn san_basics() {
    assert_eq!(san(START_FEN, "e2e4"), "e4");
    assert_eq!(san(START_FEN, "g1f3"), "Nf3");
    assert_eq!(
        san("rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", "e4d5"),
        "exd5"
    );
    assert_eq!(san("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1"), "O-O");
    assert_eq!(san("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1", "e8c8"), "O-O-O");
    assert_eq!(san("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1", "b7b8q"), "b8=Q+");
    assert_eq!(san("4k3/1P6/8/8/8/8/8/4K3 w - - 0 1", "b7b8n"), "b8=N");
    assert_eq!(
        san("rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2", "d8h4"),
        "Qh4#"
    );
    assert_eq!(
        san("rnbqkbnr/ppp2ppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3", "e5d6"),
        "exd6"
    );
}

#[test]
fn san_disambiguation() {
    // Two knights reach d2: name the file.
    assert_eq!(san("4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1", "b1d2"), "Nbd2");
    // Two rooks on the a-file reach a3: name the rank.
    assert_eq!(san("4k3/8/8/R7/8/8/8/R3K3 w - - 0 1", "a1a3"), "R1a3");
    // Rivals on the same file and the same rank: name the square.
    assert_eq!(san("4k3/8/8/8/8/Q7/8/Q1Q1K3 w - - 0 1", "a1b2"), "Qa1b2");
    // A pinned rival doesn't count.
    assert_eq!(san("4k3/4r3/8/8/8/8/4N3/2N1K3 w - - 0 1", "c1d3"), "Nd3");
}

#[test]
fn game_end_rules() {
    let mut fools = Board::startpos();
    play(&mut fools, "f2f3 e7e5 g2g4 d8h4");
    assert_eq!(fools.status(), Status::Checkmate);

    let mut stalemate = Board::from_fen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1").unwrap();
    assert_eq!(stalemate.status(), Status::Stalemate);

    let mut fifty = Board::from_fen("4k3/8/8/8/8/8/R7/4K3 w - - 100 80").unwrap();
    assert_eq!(fifty.status(), Status::FiftyMoves);

    for fen in [
        "8/8/4k3/8/8/3K4/8/8 w - - 0 1",
        "8/8/4k3/8/8/3K4/8/6B1 w - - 0 1",
        "8/8/4k3/8/8/3K4/8/6N1 w - - 0 1",
        "5b2/8/4k3/8/8/3K4/8/6B1 w - - 0 1",
    ] {
        assert_eq!(Board::from_fen(fen).unwrap().status(), Status::Insufficient, "{fen}");
    }
    // Bishops on opposite colours, or two knights' worth of pieces, can still mate.
    assert_eq!(
        Board::from_fen("4b3/8/4k3/8/8/3K4/8/6B1 w - - 0 1").unwrap().status(),
        Status::Playing
    );

    let mut rep = Board::startpos();
    play(&mut rep, "g1f3 g8f6 f3g1 f6g8");
    assert_eq!(rep.status(), Status::Playing, "twice is not yet a draw");
    play(&mut rep, "g1f3 g8f6 f3g1 f6g8");
    assert_eq!(rep.status(), Status::Repetition);
}

#[test]
fn en_passant_only_recorded_when_capturable() {
    let mut b = Board::startpos();
    play(&mut b, "e2e4");
    assert_eq!(b.to_fen(), "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
    play(&mut b, "d7d5 e4e5 f7f5");
    assert_eq!(
        b.to_fen(),
        "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3"
    );
}

fn best(fen: &str, depth: i32) -> (String, String, Option<i32>) {
    let mut b = Board::from_fen(fen).unwrap();
    let mut s = Searcher::new(8);
    let mut mate = None;
    let (m, _) = s.search(
        &mut b,
        &Limits {
            time_ms: None,
            depth,
            lines: 1,
        },
        |info, _| mate = info.mate_in(),
    );
    (move_to_uci(m), to_san(&mut b, m), mate)
}

#[test]
fn finds_mate_in_one() {
    let (_, san, mate) = best("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", 4);
    assert_eq!((san.as_str(), mate), ("Ra8#", Some(1)));
    let (_, san, mate) = best("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", 4);
    assert_eq!((san.as_str(), mate), ("Qxf7#", Some(1)));
}

#[test]
fn finds_mate_in_two() {
    // Smothered mate: 1. Qg8+ Rxg8 2. Nf7#.
    let (_, san, mate) = best("r6k/6pp/7N/8/8/1Q6/6PP/6K1 w - - 0 1", 6);
    assert_eq!(mate, Some(2));
    assert_eq!(san, "Qg8+");
}

#[test]
fn defends_against_mate() {
    // Black is mated in one by Qxf7# unless it covers f7; it must not walk into it.
    let mut b = Board::from_fen("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3").unwrap();
    let mut s = Searcher::new(8);
    let (m, score) = s.search(
        &mut b,
        &Limits {
            time_ms: None,
            depth: 5,
            lines: 1,
        },
        |_, _| {},
    );
    assert!(score > -1000, "found a defence");
    assert!(b.make(m));
    assert!(b.parse_uci("h5f7").is_none_or(|q| {
        b.make(q);
        let ok = b.status() != Status::Checkmate;
        b.unmake();
        ok
    }));
}

#[test]
fn takes_a_hanging_queen() {
    let (uci, _, _) = best("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1", 4);
    assert_eq!(uci, "d1d5");
}

#[test]
fn respects_time_limit() {
    let mut b = Board::startpos();
    let mut s = Searcher::new(8);
    let t = std::time::Instant::now();
    let (m, _) = s.search(
        &mut b,
        &Limits {
            time_ms: Some(200.0),
            depth: 64,
            lines: 1,
        },
        |_, _| {},
    );
    assert!(m != 0);
    assert!(t.elapsed().as_millis() < 600, "took {:?}", t.elapsed());
}

fn analyse(fen: &str, depth: i32, lines: usize) -> Vec<(i32, Vec<String>)> {
    let mut b = Board::from_fen(fen).unwrap();
    let mut s = Searcher::new(8);
    let mut last: Vec<(i32, i32, Vec<String>)> = Vec::new();
    s.search(
        &mut b,
        &Limits {
            time_ms: None,
            depth,
            lines,
        },
        |info, b| {
            if info.line == 1 {
                last.clear();
            }
            assert_eq!(info.line, last.len() + 1, "lines arrive in order");
            last.push((info.depth, info.score, line_to_san(b, &info.pv)));
        },
    );
    assert!(last.iter().all(|(d, _, _)| *d == last[0].0), "one depth per report");
    last.into_iter().map(|(_, score, pv)| (score, pv)).collect()
}

#[test]
fn multipv_gives_distinct_lines_best_first() {
    let lines = analyse(START_FEN, 6, 3);
    assert_eq!(lines.len(), 3);
    let firsts: Vec<&str> = lines.iter().map(|(_, pv)| pv[0].as_str()).collect();
    assert!(
        firsts[0] != firsts[1] && firsts[1] != firsts[2] && firsts[0] != firsts[2],
        "{firsts:?}"
    );
    assert!(lines.windows(2).all(|w| w[0].0 >= w[1].0), "sorted by score");
}

#[test]
fn multipv_first_line_matches_single_pv_mate() {
    // Ra8# is the only mate; the other lines must score below it.
    let lines = analyse("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", 4, 3);
    assert_eq!(lines[0].1[0], "Ra8#");
    assert!(lines[1].0 < lines[0].0);
}

#[test]
fn multipv_is_capped_by_legal_moves() {
    // The rook on the b-file leaves Black's king one move, Ka7.
    let lines = analyse("k7/8/8/8/8/8/8/1R5K b - - 0 1", 3, 5);
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert_eq!(lines[0].1[0], "Ka7");
}
