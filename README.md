# nf3

A bitboard chess engine in Rust. It runs natively as a UCI engine, and in
the browser as WebAssembly at **[chess.rohankhatua.dev](https://chess.rohankhatua.dev)**,
where you can play it, watch it think, follow live games and over-the-board
broadcasts (the World Championship included) with its suggested lines, and
check its move generator yourself.

## What it does

- **Rules, exactly.** Legal moves including castling, en passant and
  promotions; check, mate, stalemate, threefold repetition, the fifty-move
  rule and insufficient material; FEN in and out; SAN with disambiguation and
  `+`/`#`.
- **Search.** Iterative deepening, principal variation search (negamax),
  a Zobrist transposition table with mate scores adjusted by ply, quiescence
  search ordered by MVV-LVA, killer and history heuristics, null-move pruning,
  reverse futility pruning, late-move reductions, check extensions and mate
  distance pruning. It stops on a clock (checked every 2048 nodes) and plays
  the best move of the last depth it finished. MultiPV: it can report its
  best several lines, each searched with the better root moves excluded.
- **Evaluation.** PeSTO's tapered middlegame/endgame piece-square tables,
  blended by game phase (0 to 24).

## Watch live games

**Watch live** on the site follows chess as it's played, from Lichess:

- **Broadcasts** of over-the-board events, relayed from the boards. While a
  top-tier event such as the World Championship is on, **Watch live** opens
  it; otherwise it opens Lichess TV. Any live broadcast can be picked, and a
  round's boards switched between (`/?round=<id>&board=<id>`).
- **Lichess TV** channels (top rated, bullet, blitz, rapid, classical), moving
  on to the next game when one ends (`/?watch=blitz`).
- **One game or round** by its Lichess link (`/?game=<id>`).

The browser reads Lichess's public streams directly (no account, no server of
ours in between): NDJSON for online games, and for broadcasts a PGN stream
that resends a game each time it changes; nf3 converts its SAN moves to UCI. For every
new position nf3 searches its three best lines on a Web Worker, draws them as
arrows, and says whether the move then played was its first choice. You can
step back through the game with the move list or the ← and → keys while it
goes on.

## Correctness

Perft counts every legal move sequence to a fixed depth; a single wrong rule
changes the total. `cargo test --release` checks these against the
[published numbers](https://www.chessprogramming.org/Perft_Results):

| Position | Depth | Nodes |
| --- | --- | ---: |
| Start position | 5 | 4,865,609 |
| Kiwipete | 4 | 4,085,603 |
| Position 3 | 5 | 674,624 |
| Position 4 (and its mirror) | 4 | 422,333 |
| Position 5 | 4 | 2,103,487 |

Also matched by hand: start position depth 6 (119,060,324) and Kiwipete
depth 5 (193,690,690). The tests also cover make/unmake restoring the exact
position and hash, FEN round trips, SAN (including disambiguation and pinned
pieces), every draw rule, mate in one and two, and the time limit. The site's
**Verify move generator** button runs the same five positions in your browser.

## How strong is it

No rating yet: it hasn't played a rated pool, so there's no Elo to quote.
Measured speed, on an Apple M3:

| | Native (release) | Browser (WebAssembly, Chromium) |
| --- | ---: | ---: |
| Perft | 52 M nodes/s | 31 M nodes/s |
| Search | 7.6 M nodes/s | 4.1 M nodes/s |

From the start position it reaches depth 18 in about 3 seconds natively and
depth 13–15 in a second in the browser. The `.wasm` is 124 KB (49 KB gzipped).

## Run it

### As a UCI engine

```bash
cd engine
cargo build --release
./target/release/nf3
```

It speaks `uci`, `isready`, `ucinewgame`, `position startpos|fen … moves …`,
`go movetime|wtime|btime|winc|binc|movestogo|depth|infinite`, `stop`,
`setoption name MultiPV value <n>` and `quit`, so it works in any UCI GUI (Cute Chess, Arena, Banksia) or behind
[lichess-bot](https://github.com/lichess-bot-devs/lichess-bot). Two extras
for the terminal: `perft <depth>` and `d` (print the FEN).

```text
position startpos moves e2e4
go movetime 1000
info depth 13 score cp -13 nodes 1325340 nps 4860622 time 273 pv e7e5 b1c3 …
bestmove e7e5
```

### In the browser

```bash
cd web
bun install
bun dev        # builds the engine to wasm, then starts Vite
```

Needs Rust with the `wasm32-unknown-unknown` target (the build adds it with
rustup) and [Bun](https://bun.sh).

### Tests

```bash
cd engine && cargo test --release   # perft, rules, SAN, search
cd web && bun run test              # the above, plus vitest against the built wasm
```

## Architecture

```text
engine/                 Rust crate: lib (rlib + cdylib) and the `nf3` binary
  src/tables.rs         attack tables (knight, king, pawn, sliding rays), Zobrist keys
  src/board.rs          bitboards + mailbox, FEN, movegen, make/unmake, draws, perft
  src/eval.rs           PeSTO tapered evaluation
  src/search.rs         iterative deepening PVS, TT, quiescence, pruning
  src/san.rs            standard algebraic notation
  src/wasm.rs           C ABI for the browser
  src/bin/uci.rs        UCI front end (search on a thread, `stop` works)
  tests/                perft and engine tests
web/                    Vite + React + TypeScript, served as static assets on Cloudflare Workers
  src/engine/bridge.ts  typed wrapper over the wasm exports (used by the worker and the tests)
  src/engine/worker.ts  runs the engine in a Web Worker
  src/live/             Lichess game (NDJSON) and broadcast (PGN) streams, and the hooks that follow them
  src/pieces/           nf3's own piece set, one SVG per piece
```

Squares run a1 = 0 to h8 = 63. Moves are 16 bits: `from | to << 6 | flag << 12`
with the usual flags (quiet, double push, castles, capture, en passant,
promotions). Sliding attacks use the classical ray approach: the ray in each
direction, cut at the first blocker found with a bit scan.

The WebAssembly module has no wasm-bindgen: `cargo build --target
wasm32-unknown-unknown` is the whole build. It exports plain functions
(`input_ptr`, `output_ptr`/`output_len`, `load_fen`, `play`, `undo`, `state`,
`search`, `perft`), takes strings through a fixed input buffer, returns
hand-written JSON, and imports two functions from JavaScript: `env.now()` for
the clock and `env.info(ptr, len)`, which streams each finished search depth
(score, nodes, nodes/s, principal variation in UCI and SAN, and which line it
is when `search` is asked for several) to the page.

The page sends the worker the whole game (start FEN plus moves) with every
request, so it can terminate the worker mid-search (undo, new game) and start
a fresh one without losing state.

## Deploy

`main` deploys to Cloudflare Workers by `.github/workflows/deploy.yml`;
pull requests run `.github/workflows/ci.yml`.

## Licence

MIT
