// Importing games and grading their moves, against the real engine.
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchLichessGame, fetchLichessUser, prepare, readGames, readInput, type ImportedGame } from '../src/analyse/import.ts';
import { evaluateGame, gradeMoves, nextMistake, type PositionEval, type Search } from '../src/analyse/review.ts';
import { loadGames, saveGames, withGame } from '../src/analyse/store.ts';
import { Engine, START_FEN, type SearchInfo } from '../src/engine/bridge.ts';
import { firstPly, formatLine, movePairs } from '../src/lib/chess.ts';
import { parseGameRef } from '../src/live/lichess.ts';

let engine: Engine;
beforeAll(async () => {
  engine = await Engine.load(readFileSync(new URL('../src/engine/nf3.wasm', import.meta.url)));
});
afterEach(() => vi.unstubAllGlobals());

const toUci = async (fen: string, sans: readonly string[]) => engine.sanToUci(fen, sans);
const load = (pgn: string) => prepare(readGames(pgn)[0]!, toUci);

const SCHOLARS = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';

describe('reading PGN files', () => {
  it('reads bare moves without headers or a result', () => {
    expect(readGames('1. e4 e5 2. Nf3').map((g) => g.sans)).toEqual([['e4', 'e5', 'Nf3']]);
  });

  it('splits games even when one has no result', () => {
    const text = '[White "A"]\n\n1. e4 e5\n\n[White "B"]\n\n1. d4 d5 1/2-1/2\n\n[White "C"]\n[Black "D"]\n\n1. c4 *\n';
    const games = readGames(text);
    expect(games.map((g) => [g.headers.White, g.sans.length])).toEqual([['A', 2], ['B', 2], ['C', 1]]);
  });

  it('copes with a byte order mark and Windows line ends', () => {
    const [g] = readGames('\uFEFF[White "A"]\r\n[Black "B"]\r\n\r\n1. e4 {best\r\nby test} e5 1-0\r\n');
    expect(g).toMatchObject({ headers: { White: 'A', Black: 'B' }, sans: ['e4', 'e5'], result: '1-0' });
  });

  it('does not take a bracketed line inside a comment for a new game', () => {
    expect(readGames('[White "A"]\n\n1. e4 {see\n[White "X"]\n} e5 *')).toHaveLength(1);
  });

  it('finds no games in empty text', () => {
    expect(readGames('  \n ')).toEqual([]);
  });
});

describe('what was pasted', () => {
  it('is a Lichess game, a PGN, or a link nf3 cannot open', () => {
    expect(readInput(' https://lichess.org/q7ZvsdUF/black#12 ')).toEqual({ kind: 'lichess', id: 'q7ZvsdUF' });
    expect(readInput('1. e4 e5')).toEqual({ kind: 'pgn', text: '1. e4 e5' });
    expect(readInput('[Site "https://lichess.org/q7ZvsdUF"]\n\n1. e4')).toMatchObject({ kind: 'pgn' });
    expect(() => readInput('https://www.chess.com/game/live/123')).toThrow('PGN');
    expect(() => readInput('  ')).toThrow('Paste');
  });
});

describe('preparing a game', () => {
  it('keeps the players, result and moves', async () => {
    const g = await load(`[White "Ann"]\n[Black "Bob"]\n[WhiteElo "1500"]\n[Site "https://evil.example/x"]\n\n${SCHOLARS}`);
    expect(g).toMatchObject({ white: { name: 'Ann', rating: 1500 }, black: { name: 'Bob' }, result: '1-0', startFen: START_FEN });
    expect(g.moves.at(-1)).toBe('h5f7');
    expect(g.url).toBeUndefined();
    expect(g.evals).toHaveLength(8);
  });

  it('gives the same game the same id, and another game another', async () => {
    const [a, b, c] = [await load(SCHOLARS), await load(SCHOLARS), await load('1. e4 e5 *')];
    expect(a.id).toBe(b.id);
    expect(a.id).not.toBe(c.id);
  });

  it('names the move that is not legal', async () => {
    await expect(load('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf3 *')).rejects.toThrow('4… Nf3');
  });

  it('refuses variants, empty games and bad starting positions', async () => {
    await expect(load('[Variant "Crazyhouse"]\n\n1. e4 *')).rejects.toThrow('variant is Crazyhouse');
    await expect(load('[White "A"]\n\n*')).rejects.toThrow('no moves');
    await expect(load('[FEN "nonsense"]\n\n1. e4 *')).rejects.toThrow('starting position');
  });

  it('numbers moves from the starting position', async () => {
    const g = await load('[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 30"]\n\n30... Kd7 31. e4 *');
    const first = firstPly(g.startFen);
    expect(formatLine(g.sans, first)).toBe('30… Kd7 31. e4');
    expect(movePairs(g.sans, first)).toEqual([
      { n: 30, white: undefined, black: 'Kd7' },
      { n: 31, white: 'e4', black: undefined },
    ]);
  });
});

describe('Lichess', () => {
  const answer = (routes: Record<string, [number, string]>) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const [status, body] = routes[new URL(url).pathname] ?? [500, ''];
      return new Response(body, { status });
    });
  const signal = new AbortController().signal;

  it('reads the links Lichess writes in its own PGN', () => {
    expect(parseGameRef('https://lichess.org/game/q7ZvsdUF')).toBe('q7ZvsdUF');
  });

  it('fetches a game and a list of recent games', async () => {
    answer({ '/game/export/q7ZvsdUF': [200, SCHOLARS], '/api/games/user/ann': [200, `[White "ann"]\n\n1. e4 *\n\n[White "x"]\n\n1. d4 *`] });
    expect((await fetchLichessGame('q7ZvsdUF', signal))[0]!.sans).toHaveLength(7);
    expect(await fetchLichessUser('ann', signal)).toHaveLength(2);
  });

  it('tells an unknown player from one Lichess will not list', async () => {
    answer({ '/api/games/user/ann': [404, ''], '/api/user/ann': [200, '{}'], '/api/games/user/zed': [404, ''], '/api/user/zed': [404, ''] });
    await expect(fetchLichessUser('ann', signal)).rejects.toThrow('paste');
    await expect(fetchLichessUser('zed', signal)).rejects.toThrow('no player');
  });
});

/** Fixed depth, so results don't depend on the machine. */
const search: Search = async (fen, moves) => {
  engine.setPosition(fen, moves);
  let info: SearchInfo | null = null;
  engine.search(0, 7, (i) => (info = i));
  return { info, state: engine.state() };
};
async function review(game: ImportedGame) {
  const evals = [...game.evals];
  await evaluateGame(game, evals, search, (i, e) => (evals[i] = e));
  return evals as PositionEval[];
}

describe('evaluating a game', () => {
  it("calls the losing move of Scholar's mate a blunder, and only by Black", async () => {
    const g = await load(SCHOLARS);
    const evals = await review(g);
    expect(evals.at(-1)).toMatchObject({ win: 1, text: '1-0' });
    const grades = gradeMoves(g, evals);
    expect(grades[5]).toMatchObject({ grade: 'blunder', after: '#1' });
    expect(grades[6]).toBeNull();
  });

  it('scores a stalemate as a draw, so throwing away a win is a blunder', async () => {
    const g = await load('[FEN "7k/8/8/6Q1/8/8/8/K7 w - - 0 1"]\n\n1. Qg6 1/2-1/2');
    const evals = await review(g);
    expect(evals[1]).toMatchObject({ win: 0.5, text: '½-½' });
    expect(gradeMoves(g, evals)[0]?.grade).toBe('blunder');
  });

  it('scores a final threefold repetition as a draw', async () => {
    const g = await load('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 1/2-1/2');
    expect((await review(g)).at(-1)).toMatchObject({ win: 0.5, text: '½-½' });
  });

  it('gives a position with one legal move the evaluation of what follows', async () => {
    const g = await load('[FEN "7k/8/8/8/8/8/7q/K4R2 b - - 0 1"]\n\n1... Qa2+ 2. Kxa2 *');
    const evals = await review(g);
    // White's only move takes the queen.
    expect(evals[1]!.win).toBe(evals[2]!.win);
    expect(evals[1]!.best).toBe('a1a2');
    expect(evals[1]!.line[0]).toBe('Kxa2');
  });

  it('looks past a forced move when the game ends there', async () => {
    const g = await load('[FEN "7k/8/8/8/8/8/7q/K4R2 b - - 0 1"]\n\n1... Qa2+ *');
    expect((await review(g))[1]!.win).toBeGreaterThan(0.7);
  });

  it('keeps evaluations it already has', async () => {
    const g = await load('1. e4 e5 *');
    const known: PositionEval = { win: 0.5, text: '0.00', line: [], depth: 9 };
    const done: number[] = [];
    await evaluateGame(g, [known, null, known], search, (i) => done.push(i));
    expect(done).toEqual([1]);
  });
});

describe('grading', () => {
  const at = (win: number, best?: string): PositionEval => ({ win, text: String(win), best, line: ['X'], depth: 8 });
  const grade = (before: number, after: number, best = 'a2a3') =>
    gradeMoves({ startFen: START_FEN, moves: ['e2e4'] }, [at(before, best), at(after)])[0]?.grade ?? null;

  it.each([
    [0.5, 0.46, null],
    [0.5, 0.44, 'inaccuracy'],
    [0.5, 0.39, 'mistake'],
    [0.5, 0.34, 'blunder'],
    [0.5, 0.7, null],
    // +9 to +8 in pawns.
    [0.973, 0.961, null],
  ])('%f to %f is %s', (before, after, want) => expect(grade(before, after)).toBe(want));

  it("never grades nf3's own first choice", () => expect(grade(0.5, 0.2, 'e2e4')).toBeNull());

  it('grades Black by what Black loses', () => {
    const g = { startFen: START_FEN, moves: ['e2e4', 'e7e5'] };
    expect(gradeMoves(g, [at(0.5), at(0.5), at(0.7)])[1]?.grade).toBe('blunder');
    expect(gradeMoves(g, [at(0.5), at(0.5), at(0.3)])[1]).toBeNull();
  });

  it('waits until both positions are evaluated', () => {
    expect(gradeMoves({ startFen: START_FEN, moves: ['e2e4'] }, [null, at(0.1)])).toEqual([null]);
  });
});

describe('next mistake', () => {
  it('is the next bad move after the one shown, then the first again', () => {
    const bad = {} as NonNullable<ReturnType<typeof gradeMoves>[number]>;
    const judged = [null, bad, null, bad, null];
    expect([0, 1, 2, 3, 4, 5].map((ply) => nextMistake(judged, ply))).toEqual([2, 2, 4, 4, 2, 2]);
    expect(nextMistake([null, null], 0)).toBeNull();
  });
});

describe('saved games', () => {
  const storage = (initial?: string) => {
    let value: string | null = initial ?? null;
    vi.stubGlobal('localStorage', { getItem: () => value, setItem: (_: string, v: string) => (value = v) });
  };
  const game = (id: string) => ({ id, white: { name: 'A' }, black: { name: 'B' }, result: '*', startFen: START_FEN, moves: ['e2e4'], sans: ['e4'], evals: [null, null] }) as ImportedGame;

  it('come back, newest first, at most twenty', () => {
    storage();
    let games: ImportedGame[] = [];
    for (let i = 0; i < 25; i++) games = withGame(games, game(String(i)));
    saveGames(games);
    expect(loadGames()).toHaveLength(20);
    expect(loadGames()[0]!.id).toBe('24');
  });

  it('keep the analysis when the same game is imported again', () => {
    const e: PositionEval = { win: 0.5, text: '0.00', line: [], depth: 9 };
    const games = withGame([game('b'), { ...game('a'), evals: [e, e] }], game('a'));
    expect(games.map((g) => g.id)).toEqual(['a', 'b']);
    expect(games[0]!.evals).toEqual([e, e]);
  });

  it('survive corrupt or blocked storage', () => {
    storage('{oops');
    expect(loadGames()).toEqual([]);
    storage('[{"id":"x"},null]');
    expect(loadGames()).toEqual([]);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('full'); } });
    expect(loadGames()).toEqual([]);
    expect(() => saveGames([game('a')])).not.toThrow();
  });
});
