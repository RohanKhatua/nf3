// Following Lichess broadcasts: the round's PGN stream, and SAN to UCI.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Engine, normaliseSan, START_FEN } from '../src/engine/bridge.ts';
import {
  featuredBroadcast,
  lichessLink,
  parsePgn,
  parseRoundRef,
  pgnGameId,
  pgnResult,
  splitPgn,
} from '../src/live/broadcast.ts';
import { sourceFromLink, sourceFromQuery, sourceQuery } from '../src/live/source.ts';

// Recorded from /api/stream/broadcast/round/bAU22Apj.pgn during game 11 of the 2026 World Championship.
const WCC = readFileSync(new URL('./fixtures/wcc-2026-game-11.pgn', import.meta.url), 'utf8');

const SHORT = (result: string, moves = '1. e4 { [%clk 1:59:58] } 1... e5 { [%clk 1:59:50] } 2. Nf3') => `[Event "Test"]
[White "A"]
[Black "B"]
[Result "${result}"]
[GameURL "https://lichess.org/broadcast/test/round-1/abcdEFGH/gameID12"]

${moves} ${result}
`;

describe('splitPgn', () => {
  it('finds the whole game in a real stream', () => {
    const { games, rest } = splitPgn(WCC);
    expect(games).toHaveLength(1);
    expect(rest.trim()).toBe('');
  });

  it('waits for the rest of a game split across chunks', () => {
    const cut = WCC.indexOf('30. Kg1');
    const first = splitPgn(WCC.slice(0, cut));
    expect(first.games).toEqual([]);
    const second = splitPgn(first.rest + WCC.slice(cut));
    expect(second.games).toHaveLength(1);
  });

  it('splits several games and keeps a partial one', () => {
    const text = SHORT('1-0') + '\n\n' + SHORT('*') + '\n\n[Event "Next"]\n[White "C"]';
    const { games, rest } = splitPgn(text);
    expect(games).toHaveLength(2);
    expect(rest.startsWith('[Event "Next"]')).toBe(true);
  });

  it('ignores result-like text inside comments', () => {
    const { games } = splitPgn(SHORT('*', '1. e4 { White resigns? 1-0 } 1... e5'));
    expect(games).toHaveLength(1);
    expect(parsePgn(games[0]!).sans).toEqual(['e4', 'e5']);
  });
});

describe('parsePgn', () => {
  it('reads the real game: players, moves and clocks', () => {
    const g = parsePgn(splitPgn(WCC).games[0]!);
    expect(g.headers.White).toBe('Sindarov, Javokhir');
    expect(g.headers.Black).toBe('Gukesh D');
    expect(g.headers.WhiteTitle).toBe('GM');
    expect(pgnGameId(g.headers)).toBe('JCsNRDzc');
    expect(g.result).toBe('*');
    expect(g.sans.slice(0, 4)).toEqual(['Nf3', 'd5', 'g3', 'Nf6']);
    expect(g.sans).toHaveLength(115);
    expect(g.sans.at(-1)).toBe('Kf1');
    expect(g.clocks[0]).toBe(7196);
    expect(g.clocks.at(-1)).toBe(397);
  });

  it('skips variations, NAGs and annotations', () => {
    const g = parsePgn(SHORT('1/2-1/2', '1. e4! $1 (1. d4 d5 (1... Nf6)) 1... e5?! 2. Nf3 {good}'));
    expect(g.sans).toEqual(['e4!', 'e5?!', 'Nf3']);
    expect(g.result).toBe('1/2-1/2');
  });

  it('maps results', () => {
    expect(pgnResult('1-0')).toEqual({ status: 'over', winner: 'white' });
    expect(pgnResult('0-1')).toEqual({ status: 'over', winner: 'black' });
    expect(pgnResult('1/2-1/2')).toEqual({ status: 'draw' });
    expect(pgnResult('*')).toBeNull();
  });
});

describe('SAN to UCI', () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await Engine.load(readFileSync(new URL('../src/engine/nf3.wasm', import.meta.url)));
  });

  it('replays the whole real game', () => {
    const g = parsePgn(splitPgn(WCC).games[0]!);
    const { moves, error } = engine.sanToUci(START_FEN, g.sans);
    expect(error).toBeUndefined();
    expect(moves).toHaveLength(115);
    expect(moves.slice(0, 2)).toEqual(['g1f3', 'd7d5']);
    expect(moves).toContain('e1g1'); // 5. O-O
    engine.setPosition(START_FEN, moves);
    expect(engine.state().fen.split(' ')[0]).toBe('8/8/p1k2p2/6p1/3RP1P1/8/r7/5K2');
  });

  it('handles promotions, castling written with zeros and annotations', () => {
    const fen = '8/P5k1/8/8/8/8/8/4K2R w K - 0 1';
    expect(engine.sanToUci(fen, ['a8=Q+', 'Kg6', '0-0']).moves).toEqual(['a7a8q', 'g7g6', 'e1g1']);
    expect(engine.sanToUci(fen, ['a8Q']).moves).toEqual(['a7a8q']);
  });

  it('stops at an illegal move', () => {
    const r = engine.sanToUci(START_FEN, ['e4', 'e5', 'Ke3']);
    expect(r.moves).toEqual(['e2e4', 'e7e5']);
    expect(r.error).toMatch(/Ke3/);
  });

  it('normalises SAN', () => {
    expect(normaliseSan('Qxf7#')).toBe('Qxf7');
    expect(normaliseSan('0-0-0+')).toBe('O-O-O');
    expect(normaliseSan('exd8N')).toBe('exd8=N');
  });
});

describe('lichessLink', () => {
  it('keeps only https links on lichess.org', () => {
    const url = 'https://lichess.org/broadcast/x/game-11/bAU22Apj/JCsNRDzc';
    expect(lichessLink(url)).toBe(url);
    expect(lichessLink('javascript:alert(1)')).toBeUndefined();
    expect(lichessLink('http://lichess.org/abc')).toBeUndefined();
    expect(lichessLink('https://lichess.org.evil.com/abc')).toBeUndefined();
    expect(lichessLink('not a url')).toBeUndefined();
    expect(lichessLink(undefined)).toBeUndefined();
  });
});

describe('sources', () => {
  it('reads broadcast links', () => {
    const url = 'https://lichess.org/broadcast/fide-world-chess-championship-2026/game-11/bAU22Apj';
    expect(parseRoundRef(url)).toBe('bAU22Apj');
    expect(parseRoundRef('bAU22Apj')).toBe('bAU22Apj');
    expect(sourceFromLink(url)).toEqual({ kind: 'broadcast', round: 'bAU22Apj', game: undefined });
    expect(sourceFromLink(`${url}/JCsNRDzc`)).toEqual({ kind: 'broadcast', round: 'bAU22Apj', game: 'JCsNRDzc' });
    expect(sourceFromLink('lichess.org/Lq7cw24C')).toEqual({ kind: 'game', id: 'Lq7cw24C' });
    expect(sourceFromLink('https://lichess.org/broadcast/nothing')).toBeNull();
  });

  it('round-trips the query string', () => {
    for (const s of [
      { kind: 'featured' },
      { kind: 'tv', channel: 'blitz' },
      { kind: 'game', id: 'Lq7cw24C' },
      { kind: 'broadcast', round: 'bAU22Apj' },
      { kind: 'broadcast', round: 'bAU22Apj', game: 'JCsNRDzc' },
    ] as const) {
      expect(sourceFromQuery(sourceQuery(s))).toEqual({
        ...s,
        ...(s.kind === 'broadcast' && !('game' in s) ? { game: undefined } : {}),
      });
    }
    expect(sourceFromQuery('')).toBeNull();
    expect(sourceFromQuery('?watch=nonsense')).toEqual({ kind: 'featured' });
  });

  it('features only the biggest live event', () => {
    const b = (tier: number, ongoing: boolean) => ({
      tour: 'T',
      round: 'R',
      roundId: `r${tier}${ongoing}`,
      tier,
      ongoing,
    });
    expect(featuredBroadcast([b(4, true), b(5, true)])?.tier).toBe(5);
    expect(featuredBroadcast([b(5, false), b(4, true)])).toBeUndefined();
  });
});
