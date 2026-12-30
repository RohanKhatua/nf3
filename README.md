# nf3

A bitboard chess engine in Rust. It runs natively as a UCI engine, and in
the browser as WebAssembly at **[chess.rohankhatua.dev](https://chess.rohankhatua.dev)**,
where you can play it, watch it think, go over your own games, follow live games and over-the-board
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

## Analyse your games

**Analyse** (`/?analyse`) goes over a finished game and shows where it was won
and lost:

- **Import** a PGN (pasted, chosen or dropped as a file), a Lichess game link,
  or a Lichess player's recent games by username. A file with several games
  lists them to choose from. Standard chess only.
- **Every position** is searched for half a second, from the last move back so
  the hash table already knows what follows. You can browse meanwhile, and a
  half-finished analysis carries on after a reload.
- **Moves are graded by winning chance lost**, not pawns: 5 points is an
  inaccuracy, 10 a mistake, 15 a blunder (Lichess's thresholds). The graph,
  the move list and **Next mistake** all jump to them, and each shows the line
  nf3 preferred. These are nf3's opinions at half a second a move, so trust it
  on blunders more than on fine points.

The last 20 games and their analysis are kept in the browser (localStorage).
Lichess documents the username lookup as public but may refuse it; the page
then says so, and links and PGN still work.

## Train

**Train** (`/?train`) is an opening and endgame trainer built on the same
engine:

- **Three opening courses**: the Accelerated Dragon as Black (with the
  Maroczy Bind, Rossolimo, 3.Bc4, 3.Nc3, Grand Prix, Closed, Alapin and
  Smith-Morra), 1.d4 Nf6 2.c4 e6 3.Nf3 as White against the Indian defences
  (plus the King's Indian, Grünfeld, Old Indian and 1…e6), and the Queen's
  Gambit Declined with a 2…c5 / …Qb6 plan against the London as Black. Each
  line has a short comment at its key moves.
- **Learn** shows your move as an arrow; **Drill** asks for it from memory,
  with an optional recall clock (10 or 5 seconds a move). A line played
  without a mistake comes back after 1, 3, 7, 14 and then 30 days; a mistake
  sends it back to the start. **Next line to practise** picks what's due.
- **Play on against nf3** from wherever a line ends, to practise the
  middlegame plans.
- **Endgames**: mate with queen or rook, win king-and-pawn endings
  (opposition, the spare pawn move), and two stalemate traps, all against nf3
  defending. Only a mate counts.

Progress is kept in the browser (localStorage). `src/train/repertoire.ts`
holds the lines as PGN-style text; the tests play every one through the
engine.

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

**About 2490 Elo** (95% interval 2430 to 2560) on the scale of computer chess
rating lists, from 200 games at 10 s + 0.1 s a move on one core of a 2.1 GHz
Xeon:

| Opponent | Its rating | Won | Drawn | Lost | Score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stockfish 16, `UCI_Elo` 2000 | 2000 | 34 | 0 | 6 | 85.0% |
| Stockfish 16, `UCI_Elo` 2200 | 2200 | 49 | 1 | 10 | 82.5% |
| Stockfish 16, `UCI_Elo` 2400 | 2400 | 34 | 5 | 21 | 60.8% |
| Fruit 2.1 | 2695 | 11 | 9 | 20 | 38.8% |

The rating is the one that best explains all 200 results; the interval comes
from resampling the opening pairs. Openings were 8 random half-moves that
Stockfish scored within 0.6 pawns, each played twice with colours swapped; no
books, 64 MB hash. nf3 lost no games on time or to illegal moves.

Read it as an estimate:

- The interval covers luck only, not errors in the opponents' ratings. Those
  were set at other time controls, and Fruit's is a
  [CCRL 40/15 figure quoted on TalkChess](https://talkchess.com/viewtopic.php?p=858790).
  Against the Stockfish levels alone the estimate is 2450.
- It depends on speed: 100 games at 3 s + 0.03 s gave 2350 (2280 to 2410). The
  browser build searches at a bit over half the native speed.
- It isn't comparable with Lichess, Chess.com or FIDE ratings.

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
  src/analyse/          importing games (import.ts), evaluating and grading them (review.ts), saved games (store.ts)
  src/train/            the trainer's courses (repertoire.ts) and spaced repetition (progress.ts)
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
