# Analyse Imported Games Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Analyse page that imports finished games and grades every move with nf3.

**Architecture:** Pure modules in `web/src/analyse/` (import, grading, storage) tested in Node, one hook that runs the engine worker over a game, and a view built from the existing board, lines and move list.

**Tech Stack:** React 19, TypeScript, Vitest, the existing wasm engine. No new dependencies.

**Spec:** docs/superpowers/specs/2026-12-30-analyse-games-design.md

## Global Constraints

- Everything runs in the browser; the last 20 games are kept in localStorage.
- 500 ms a position. Grades at 5, 10 and 15 points of winning chance lost.
- Standard chess only. PGN text is untrusted: links go through `lichessLink`.

## Review Focus

- PGN with no headers, no result, CRLF or a BOM: imports normally (Task 1).
- A game starting from a FEN with Black to move: move numbers are right (Task 1).
- A forced move: not blamed on the move before it (Task 2).
- Games ending in mate, stalemate or repetition: graded by the real outcome (Task 2).
- Storage full, blocked or corrupt: the page still works for this visit (Task 2).

### Task 1: Import

**Files:** Create `web/src/analyse/import.ts`, `web/test/analyse.test.ts`. Modify `web/src/lib/chess.ts`, `web/src/live/lichess.ts`.

**Produces:** `splitPgnFile(text): string[]`; `readGames(text): PgnGame[]`; `prepare(pgn, toUci): ImportedGame` (throws `ImportError`); `fetchLichessGame(id, signal)`, `fetchLichessUser(name, signal)`, both `Promise<PgnGame[]>`; `firstPly(fen): number`; `movePairs(sans, first = 0)`.

- [ ] Tests: the Review Focus inputs above; several games, one without a result; a `[` line inside a comment; an illegal move reported as `4… Nf6`; a variant refused; a username 404 told apart from an account Lichess won't list.
- [ ] Run and see them fail; implement; run and see them pass; commit.

### Task 2: Grading and storage

**Files:** Create `web/src/analyse/review.ts`, `web/src/analyse/store.ts`. Modify `web/src/lib/chess.ts` (`winChance`). Test in `web/test/analyse.test.ts`.

**Produces:** `PositionEval { win, text, best?, line, depth }` (White's view); `evaluateGame(game, evals, search, onEval)`; `gradeMoves(game, evals): (Judgement | null)[]`; `loadGames()`, `saveGames(games)`, `withGame(games, game)`.

- [ ] Tests: thresholds; a pawn lost at +9 not graded; first choice not graded; Scholar's mate against the real engine grades Black's losing move a blunder; forced positions; terminal positions; resuming part-done evals; 20-game limit; corrupt storage.
- [ ] Run and see them fail; implement; run and see them pass; commit.

### Task 3: The page

**Files:** Create `web/src/analyse/useReview.ts`, `web/src/components/EvalGraph.tsx`, `web/src/components/PlayerBar.tsx`, `web/src/engine/useGameState.ts`, `web/src/views/Analyse.tsx`. Modify `App.tsx`, `Watch.tsx` (use the extracted pieces), `MoveList.tsx` (marks, first ply), `styles.css`, `README.md`.

**Produces:** route `/?analyse` (import) and `/?analyse=<id>` (a saved game).

- [ ] Build it; lint, type-check, all tests, production build.
- [ ] Drive it in Chromium: paste, file, link, several games, bad PGN, username refusal, graph click, Next mistake, reload, phone width.
- [ ] Update the README; commit.
