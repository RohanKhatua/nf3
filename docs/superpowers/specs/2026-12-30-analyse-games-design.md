# Analyse imported games: design

**Why.** Go over your own finished games and see where they went wrong,
alongside the trainer. Watch live can replay a Lichess game, but only judges a
move if the position before it happened to be searched.

**Goals.** An **Analyse** page next to Play, Train and Watch live.

- *Import*: paste a PGN, choose or drop a file, paste a Lichess game link, or
  enter a Lichess username and pick a recent game. Several games in one file
  show a list to choose from.
- *Analysis*: starts by itself, about half a second a position, with progress
  shown; the game can be browsed meanwhile.
- *Results*: inaccuracies, mistakes and blunders per side; an evaluation graph
  that jumps to a move when clicked; for each bad move the score before and
  after and nf3's best move.
- *Stepping*: board, arrows, three lines and ← → as in Watch live, plus **Next
  mistake**.
- *Grading*: by winning chance lost, so a pawn dropped when already winning
  easily isn't a blunder.
- *Errors*: a bad PGN names the move that failed. Standard chess only.
- *Storage*: the last 20 games and their analysis, in this browser only.

**Not now.** Chess.com usernames, written explanations, drills from mistakes,
accounts, a server.

**Approaches.** (1) PGN plus Lichess links and usernames: covers any site
through PGN and reuses the Lichess code. *Chosen.* (2) PGN only: least work, but
every game is exported by hand. (3) Username lookup for Lichess and Chess.com:
least friction, but a second API to build and keep working.

**Settled while writing this up**

- Grades use Lichess's thresholds: 5, 10 and 15 percentage points of winning
  chance lost. nf3's own first choice is never graded.
- Positions are searched last to first, so the hash table already knows what
  follows. nf3 stops at depth 1 when there is one legal move, so such a
  position takes the evaluation of the one after it.
- Lichess's username endpoint (`/api/games/user/{name}`) is documented as
  public, but answered 404 for every account when tried on 2026-12-30. It is
  built as documented; when Lichess refuses for an account that exists, the page
  says so and suggests a link or PGN.
