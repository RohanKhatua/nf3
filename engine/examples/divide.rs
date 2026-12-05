fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut b = nf3::Board::from_fen(&a[1]).unwrap();
    let d: u32 = a[2].parse().unwrap();
    let mut v: Vec<String> = b
        .legal_moves()
        .as_slice()
        .iter()
        .map(|&m| {
            b.make(m);
            let n = b.perft(d - 1);
            b.unmake();
            format!("{} {}", nf3::board::move_to_uci(m), n)
        })
        .collect();
    v.sort();
    for s in v {
        println!("{s}");
    }
}
