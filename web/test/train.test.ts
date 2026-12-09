// The trainer's lines, endgames and spaced repetition, checked against the real engine.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Engine, START_FEN } from '../src/engine/bridge.ts';
import { afterRun, dueText, INTERVAL_DAYS, lineStatus, nextLine, type Progress } from '../src/train/progress.ts';
import { COURSES, parseLine } from '../src/train/repertoire.ts';

let engine: Engine;

beforeAll(async () => {
  engine = await Engine.load(readFileSync(new URL('../src/engine/nf3.wasm', import.meta.url)));
});

const DAY = 24 * 60 * 60 * 1000;
const openings = COURSES.flatMap((c) => (c.kind === 'opening' ? [c] : []));
const endgames = COURSES.flatMap((c) => (c.kind === 'endgame' ? [c] : []));

describe('reading lines', () => {
  it('splits moves, move numbers and comments', () => {
    const { sans, notes } = parseLine('1.e4 c5 2.Nf3 {A   comment\n  over lines.} Nc6 3...d6');
    expect(sans).toEqual(['e4', 'c5', 'Nf3', 'Nc6', 'd6']);
    expect(notes).toEqual([undefined, undefined, 'A comment over lines.', undefined, undefined]);
  });

  it('rejects a comment with no move before it', () => {
    expect(() => parseLine('{oops} 1.e4')).toThrow();
  });
});

describe('the repertoire', () => {
  it('has unique course and line ids', () => {
    expect(new Set(COURSES.map((c) => c.id)).size).toBe(COURSES.length);
    for (const c of COURSES) expect(new Set(c.lines.map((l) => l.id)).size).toBe(c.lines.length);
  });

  for (const course of openings) {
    describe(course.name, () => {
      for (const line of course.lines) {
        it(`${line.name}: every move is legal and the line ends on your move`, () => {
          const { sans } = parseLine(line.pgn);
          const res = engine.sanToUci(START_FEN, sans);
          expect(res.error).toBeUndefined();
          expect(res.moves).toHaveLength(sans.length);
          // The last move is yours, so the line ends with something to remember.
          const yourLast = course.side === 'w' ? sans.length % 2 === 1 : sans.length % 2 === 0;
          expect(yourLast).toBe(true);
          engine.setPosition(START_FEN, res.moves);
          expect(engine.state().status).toBe('playing');
        });
      }
    });
  }

  for (const course of endgames) {
    for (const eg of course.lines) {
      it(`${eg.name}: a legal position with play left in it`, () => {
        expect(engine.loadFen(eg.fen)).toBe(true);
        expect(engine.state().status).toBe('playing');
      });
    }
  }

  it('mates in one where the stalemate drills say so', () => {
    for (const [id, mate] of [
      ['stalemate-queen', 'Qc8#'],
      ['boxed-king', 'g7#'],
    ] as const) {
      const eg = endgames[0]!.lines.find((l) => l.id === id)!;
      engine.setPosition(eg.fen, []);
      expect(engine.search(0, 3).san).toBe(mate);
    }
  });
});

describe('spaced repetition', () => {
  const now = Date.UTC(2026, 11, 9);

  it('moves a clean drill one interval further', () => {
    let p = afterRun(undefined, true, 0, now);
    expect(p).toEqual({ box: 1, due: now + DAY, runs: 1, clean: 1 });
    p = afterRun(p, true, 0, now);
    expect(p.box).toBe(2);
    expect(p.due).toBe(now + INTERVAL_DAYS[2] * DAY);
  });

  it('stops at the longest interval', () => {
    let p = afterRun(undefined, true, 0, now);
    for (let i = 0; i < 10; i++) p = afterRun(p, true, 0, now);
    expect(p.box).toBe(INTERVAL_DAYS.length - 1);
    expect(dueText(p, now)).toBe('in 30 days');
  });

  it('sends a line back to the start after a mistake', () => {
    const learned = afterRun(afterRun(undefined, true, 0, now), true, 0, now);
    const p = afterRun(learned, true, 2, now);
    expect(p.box).toBe(0);
    expect(p.due).toBe(now);
    expect(p.clean).toBe(2);
    expect(lineStatus(p, now)).toBe('due');
  });

  it('counts a run with the moves shown without scheduling it', () => {
    const p = afterRun(undefined, false, 0, now);
    expect(p.runs).toBe(1);
    expect(lineStatus(p, now)).toBe('new');
  });

  it('picks due lines first, then started ones, then new ones', () => {
    const keys = ['c/a', 'c/b', 'c/c', 'c/d'];
    const progress: Progress = {
      'c/a': { box: 2, due: now + DAY, runs: 2, clean: 2 },
      'c/c': { box: 0, due: now, runs: 1, clean: 0 },
    };
    expect(nextLine(keys, progress, now)).toBe('c/c');
    progress['c/d'] = { box: 1, due: now - DAY, runs: 1, clean: 1 };
    expect(nextLine(keys, progress, now)).toBe('c/d');
    expect(nextLine(keys, progress, now, 'c/d')).toBe('c/c');
    expect(nextLine(['c/a'], progress, now)).toBeNull();
    expect(nextLine(['c/a', 'c/b'], progress, now)).toBe('c/b');
  });
});
