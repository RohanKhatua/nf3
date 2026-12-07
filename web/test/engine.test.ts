// Drives the real WebAssembly build through the same bridge the worker uses.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Engine, START_FEN, type SearchInfo } from '../src/engine/bridge.ts';
import { PERFT_CASES } from '../src/lib/perft.ts';

let engine: Engine;

beforeAll(async () => {
  engine = await Engine.load(readFileSync(new URL('../src/engine/nf3.wasm', import.meta.url)));
});

describe('engine over the C ABI', () => {
  it('reports the start position', () => {
    engine.setPosition(START_FEN, []);
    const s = engine.state();
    expect(s.fen).toBe(START_FEN);
    expect(s.turn).toBe('w');
    expect(s.moves).toHaveLength(20);
    expect(s.moves.find((m) => m.uci === 'g1f3')?.san).toBe('Nf3');
  });

  it('plays, rejects illegal moves, and undoes', () => {
    engine.setPosition(START_FEN, ['e2e4', 'e7e5']);
    expect(engine.play('e1e3')).toBe(false);
    expect(engine.play('g1f3')).toBe(true);
    expect(engine.state().history.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(engine.undo()).toBe(true);
    expect(engine.state().history).toHaveLength(2);
  });

  it('sees checkmate', () => {
    engine.setPosition(START_FEN, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    const s = engine.state();
    expect(s.status).toBe('checkmate');
    expect(s.check).toBe(true);
    expect(s.history.at(-1)?.san).toBe('Qh4#');
  });

  it('streams search info and finds a mate', () => {
    engine.setPosition('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', []);
    const infos: SearchInfo[] = [];
    const result = engine.search(0, 4, (i) => infos.push(i));
    expect(result.best).toBe('a1a8');
    expect(result.san).toBe('Ra8#');
    expect(infos.length).toBeGreaterThan(0);
    expect(infos.at(-1)?.score).toEqual({ mate: 1 });
    expect(infos.at(-1)?.san[0]).toBe('Ra8#');
  });

  it('finds several distinct lines, best first', () => {
    engine.setPosition(START_FEN, ['e2e4', 'e7e5']);
    const infos: SearchInfo[] = [];
    const result = engine.search(0, 6, (i) => infos.push(i), 3);
    const last = infos.filter((i) => i.depth === 6);
    expect(last.map((i) => i.line)).toEqual([1, 2, 3]);
    expect(new Set(last.map((i) => i.pv[0])).size).toBe(3);
    expect(last[0]?.pv[0]).toBe(result.best);
    const cp = last.map((i) => ('cp' in i.score ? i.score.cp : 0));
    expect(cp[0]).toBeGreaterThanOrEqual(cp[1]!);
    expect(cp[1]).toBeGreaterThanOrEqual(cp[2]!);
  });

  it('stops on time', () => {
    engine.setPosition(START_FEN, []);
    const start = performance.now();
    const result = engine.search(150);
    expect(result.best).not.toBeNull();
    expect(performance.now() - start).toBeLessThan(600);
  });

  it.each(PERFT_CASES.map((c) => [c.name, c] as const))('perft: %s', (_, c) => {
    expect(engine.loadFen(c.fen)).toBe(true);
    expect(engine.perft(c.depth)).toBe(c.expected);
  });
});
