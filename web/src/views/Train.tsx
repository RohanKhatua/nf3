// The trainer: learn opening lines with the moves shown, drill them from
// memory with spaced repetition, play on against nf3 from where a line ends,
// and convert won endgames without stalemating.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type Arrow } from '../components/Board';
import { MoveList } from '../components/MoveList';
import { START_FEN, type Color, type GameState } from '../engine/bridge';
import { Cancelled, EngineClient } from '../engine/client';
import {
  afterRun,
  dueText,
  lineStatus,
  loadProgress,
  nextLine,
  saveProgress,
  type LineProgress,
  type Progress,
} from '../train/progress';
import { COURSES, findCourse, lineKey, parseLine, type Course } from '../train/repertoire';

type Mode = 'learn' | 'drill';
/**
 * line: following an opening line; done: reached its end; spar: playing on
 * against nf3 (endgames start here); over: that game has ended.
 */
type Phase = 'line' | 'done' | 'spar' | 'over';

interface Run {
  /** Line, mode and attempt: a new id starts a new run. */
  id: string;
  /** The line's key in the progress store. */
  key: string;
  opening: boolean;
  fen: string;
  /** The line's moves in UCI and SAN, with comments; empty for an endgame. */
  line: string[];
  sans: string[];
  notes: (string | undefined)[];
  moves: string[];
  drill: boolean;
  /** Moves you didn't find from memory. */
  mistakes: number;
  /** The move you're on was counted as a mistake already. */
  missed: boolean;
  /** The move you're on is shown on the board. */
  revealed: boolean;
  /** SAN of the last move you tried that isn't the line. */
  wrong: string | null;
  phase: Phase;
  recorded: boolean;
}

const RECALL = [
  { value: 0, label: 'Off' },
  { value: 10, label: '10 s' },
  { value: 5, label: '5 s' },
] as const;
const THINK = [
  { value: 100, label: '0.1 s' },
  { value: 300, label: '0.3 s' },
  { value: 1000, label: '1 s' },
] as const;
const OPPONENT_DELAY_MS = 450;

/** A run and the position it has reached; `at` is when that position appeared (performance.now()). */
interface View {
  run: Run;
  state: GameState;
  at: number;
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={o.value === value ? 'on' : ''}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function badge(p: LineProgress | undefined, now: number): string {
  const status = lineStatus(p, now);
  if (status === 'new') return p ? 'started' : 'new';
  if (status === 'due') return 'due';
  return dueText(p!, now);
}

function courseCounts(course: Course, progress: Progress, now: number) {
  let learned = 0;
  let due = 0;
  for (const l of course.lines) {
    const s = lineStatus(progress[lineKey(course, l.id)], now);
    if (s !== 'new') learned++;
    if (s === 'due') due++;
  }
  return { learned, due, total: course.lines.length };
}

export function Train({
  courseId,
  lineId,
  onSelect,
}: {
  courseId?: string;
  lineId?: string;
  onSelect: (course: string, line?: string) => void;
}) {
  // Rules on one worker and searches on another, so a search can be stopped without losing the position.
  const [rules] = useState(() => new EngineClient());
  const [engine] = useState(() => new EngineClient());
  useEffect(
    () => () => {
      rules.dispose();
      engine.dispose();
    },
    [rules, engine],
  );

  const [progress, setProgress] = useState<Progress>(loadProgress);
  const [now, setNow] = useState(() => Date.now());
  const course = findCourse(courseId) ?? COURSES[0]!;
  const keys = useMemo(() => course.lines.map((l) => lineKey(course, l.id)), [course]);
  const suggested = nextLine(keys, progress, now);
  const active =
    course.lines.find((l) => l.id === lineId) ??
    course.lines.find((l) => lineKey(course, l.id) === suggested) ??
    course.lines[0]!;
  const key = lineKey(course, active.id);
  const side: Color = course.side;
  const opening = course.kind === 'opening';

  const [mode, setMode] = useState<Mode>(() => (lineStatus(progress[key], now) === 'new' ? 'learn' : 'drill'));
  const [recall, setRecall] = useState<number>(0);
  const [recallSince, setRecallSince] = useState(0);
  const [thinkMs, setThinkMs] = useState<number>(300);
  // Read when a search starts, so changing it doesn't restart one.
  const thinkRef = useRef(thinkMs);
  const [orientation, setOrientation] = useState<Color>(side);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by every commit, so a late answer from the rules worker is dropped.
  const gen = useRef(0);
  const busy = useRef(false);

  // A different line: pick the mode it needs and face the board the right way.
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setMode(lineStatus(progress[key], now) === 'new' ? 'learn' : 'drill');
    setOrientation(side);
  }

  const runId = `${key}|${opening ? mode : 'play'}|${attempt}`;
  const current = view && view.run.id === runId ? view : null;
  const run = current?.run ?? null;
  const state = current?.state ?? null;

  /** Shows `next` once the rules engine has its position, and records a finished line or endgame. */
  const commit = useCallback(
    async (next: Run) => {
      const mine = ++gen.current;
      busy.current = true;
      try {
        const res = await rules.request<'state'>({ type: 'state', fen: next.fen, moves: next.moves });
        if (mine !== gen.current) return;
        let r = next;
        const s = res.state;
        if (r.phase === 'spar' && s.status !== 'playing') {
          const won = s.status === 'checkmate' && s.turn !== side;
          // An endgame only counts if you mate.
          r = { ...r, phase: 'over', mistakes: r.opening || won ? r.mistakes : 1 };
        }
        if (!r.recorded && (r.opening ? r.phase === 'done' : r.phase === 'over')) {
          const done = { ...r, recorded: true };
          const t = Date.now();
          setProgress((p) => {
            const updated = { ...p, [done.key]: afterRun(p[done.key], done.drill, done.mistakes, t) };
            saveProgress(updated);
            return updated;
          });
          setNow(t);
          r = done;
        }
        busy.current = false;
        setError(null);
        setView({ run: r, state: s, at: performance.now() });
      } catch (e) {
        if (mine !== gen.current) return;
        busy.current = false;
        if (!(e instanceof Cancelled)) setError(String(e));
      }
    },
    [rules, side],
  );

  // Start a run of the active line; it starts over when the line, the mode or the attempt changes.
  useEffect(() => {
    let live = true;
    const base = {
      id: runId,
      key,
      moves: [],
      mistakes: 0,
      missed: false,
      revealed: false,
      wrong: null,
      recorded: false,
    };
    const start: Promise<Run> =
      'fen' in active
        ? Promise.resolve({
            ...base,
            opening: false,
            fen: active.fen,
            line: [],
            sans: [],
            notes: [],
            drill: true,
            phase: 'spar',
          })
        : rules.request<'san'>({ type: 'san', fen: START_FEN, sans: parseLine(active.pgn).sans }).then((res) => {
            if (res.error) throw new Error(res.error);
            const { sans, notes } = parseLine(active.pgn);
            return {
              ...base,
              opening: true,
              fen: START_FEN,
              line: res.moves,
              sans,
              notes,
              drill: mode === 'drill',
              phase: 'line',
            };
          });
    start
      .then((r) => {
        if (live) void commit(r);
      })
      .catch((e) => live && !(e instanceof Cancelled) && setError(String(e)));
    return () => {
      live = false;
      engine.restart();
    };
  }, [runId, key, active, mode, rules, engine, commit]);

  const ply = run?.moves.length ?? 0;
  const yourTurn = !!state && state.turn === side && state.status === 'playing';
  const expected = run && run.phase === 'line' ? run.line[ply] : undefined;

  // The opponent's moves in a line play themselves.
  useEffect(() => {
    if (!run || run.phase !== 'line' || !state || yourTurn || !expected) return;
    const t = setTimeout(() => void commit(advance(run, expected)), OPPONENT_DELAY_MS);
    return () => clearTimeout(t);
  }, [run, state, yourTurn, expected, commit]);

  // nf3 plays the other side once a line is over, and defends in the endgames.
  const engineTurn = run?.phase === 'spar' && !!state && state.status === 'playing' && state.turn !== side;
  useEffect(() => {
    if (!run || !engineTurn) return;
    let live = true;
    engine
      .request<'search'>({ type: 'search', fen: run.fen, moves: run.moves, ms: thinkRef.current })
      .then((res) => {
        const best = res.result.best;
        if (live && best) void commit({ ...run, moves: [...run.moves, best] });
      })
      .catch((e) => live && !(e instanceof Cancelled) && setError(String(e)));
    return () => {
      live = false;
    };
  }, [run, engineTurn, engine, commit]);

  // The recall clock: find the move in time or it counts as a miss.
  const timed = !!current && !!run && run.drill && recall > 0 && run.phase === 'line' && yourTurn && !run.revealed;
  const deadline = timed ? Math.max(current.at, recallSince) + recall * 1000 : null;
  const [clockNow, setClockNow] = useState(() => performance.now());
  useEffect(() => {
    if (deadline === null || !run) return;
    const t = setInterval(() => {
      const n = performance.now();
      setClockNow(n);
      if (n >= deadline) {
        clearInterval(t);
        setView((v) => (v && v.run === run ? { ...v, run: reveal(v.run) } : v));
      }
    }, 100);
    return () => clearInterval(t);
  }, [deadline, run]);
  const remaining = deadline === null ? null : Math.min(recall, Math.max(0, (deadline - clockNow) / 1000));

  function onMove(uci: string) {
    if (!current || !run || !state || busy.current) return;
    if (run.phase === 'spar') {
      void commit({ ...run, moves: [...run.moves, uci] });
      return;
    }
    if (run.phase !== 'line' || !expected) return;
    if (uci === expected) {
      void commit(advance(run, uci));
      return;
    }
    const san = state.moves.find((m) => m.uci === uci)?.san ?? uci;
    // In a drill, a second wrong try shows the move.
    const next = run.wrong !== null && run.drill ? reveal(run) : countMiss(run);
    setView({ ...current, run: { ...next, wrong: san } });
  }

  function pick(lineIdNext: string) {
    engine.restart();
    setAttempt((a) => a + 1);
    onSelect(course.id, lineIdNext);
  }

  function nextToPractise() {
    const t = Date.now();
    setNow(t);
    const k = nextLine(keys, progress, t, key);
    if (k) pick(k.slice(course.id.length + 1));
  }

  const counts = courseCounts(course, progress, now);
  const arrows: Arrow[] =
    run && expected && yourTurn && (!run.drill || run.revealed)
      ? [{ from: expected.slice(0, 2), to: expected.slice(2, 4), rank: 0 }]
      : [];
  const canMove = !!run && !!state && yourTurn && (run.phase === 'line' || run.phase === 'spar');
  const note =
    run && run.phase !== 'spar' && run.phase !== 'over' ? run.notes[Math.min(ply, run.notes.length) - 1] : undefined;
  const endgame = !opening && 'fen' in active ? active : null;
  const nextKey = nextLine(keys, progress, now, key);

  return (
    <main className="layout">
      <div className="play">
        <div className="intro">
          <h1>{course.name}</h1>
          <p className="muted">{course.summary}</p>
        </div>
        {state && run ? (
          <Board
            fen={state.fen}
            orientation={orientation}
            legal={canMove ? state.moves.map((m) => m.uci) : []}
            lastMove={run.moves.at(-1)}
            check={state.check}
            onMove={onMove}
            arrows={arrows}
          />
        ) : (
          <div className="board-wrap">
            <div className="board placeholder" />
          </div>
        )}
        <p className={`status${state?.check && state.status === 'playing' ? ' check' : ''}`} role="status">
          {statusLine({ run, state, side, yourTurn, expected, opening })}
          {remaining !== null && <span className={`recall${remaining < 3 ? ' low' : ''}`}>{remaining.toFixed(1)}</span>}
        </p>
        {endgame && run?.phase === 'spar' && run.moves.length === 0 && <p className="note">{endgame.task}</p>}
        {endgame && run?.phase === 'over' && run.mistakes > 0 && <p className="note">{endgame.lesson}</p>}
        {note && <p className="note">{note}</p>}
        {error && <p className="small bad">{error}</p>}
      </div>

      <aside className="side">
        <section className="panel" aria-labelledby="course-title">
          <header className="panel-head">
            <h2 id="course-title">Course</h2>
            <span className="muted small">
              {counts.learned} of {counts.total} learned{counts.due > 0 ? ` · ${counts.due} due` : ''}
            </span>
          </header>
          <div className="chips" role="radiogroup" aria-label="Course">
            {COURSES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={c.id === course.id}
                className={c.id === course.id ? 'on' : ''}
                onClick={() => {
                  if (c.id === course.id) return;
                  engine.restart();
                  onSelect(c.id);
                }}
              >
                {c.short}
              </button>
            ))}
          </div>
          <ul className="events boards lines-list" aria-label="Lines">
            {course.lines.map((l) => {
              const k = lineKey(course, l.id);
              const b = badge(progress[k], now);
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    className={l.id === active.id ? 'on' : ''}
                    onClick={() => pick(l.id)}
                    aria-current={l.id === active.id}
                  >
                    <span className="event-name">{l.name}</span>
                    <span className={`event-round${b === 'due' ? ' due' : ''}`}>{b}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn primary wide" onClick={nextToPractise} disabled={!nextKey}>
            {nextKey ? 'Next line to practise' : 'Everything here is learned'}
          </button>
        </section>

        <section className="panel" aria-label="Practice">
          {opening && (
            <>
              <Segmented
                label="Mode"
                value={mode}
                options={[
                  { value: 'learn', label: 'Learn: moves shown' },
                  { value: 'drill', label: 'Drill: from memory' },
                ]}
                onChange={setMode}
              />
              {mode === 'drill' && (
                <Segmented
                  label="Recall clock, per move"
                  value={recall}
                  options={RECALL}
                  onChange={(s) => {
                    setRecall(s);
                    setRecallSince(performance.now());
                  }}
                />
              )}
            </>
          )}
          {(!opening || run?.phase === 'spar' || run?.phase === 'over' || run?.phase === 'done') && (
            <Segmented
              label="nf3 thinks for"
              value={thinkMs}
              options={THINK}
              onChange={(ms) => {
                setThinkMs(ms);
                thinkRef.current = ms;
              }}
            />
          )}
          <div className="actions">
            {run?.phase === 'line' && run.drill && (
              <button
                type="button"
                className="btn"
                disabled={!yourTurn || run.revealed}
                onClick={() => current && setView({ ...current, run: reveal(run) })}
              >
                Show move
              </button>
            )}
            {run?.phase === 'done' && (
              <button type="button" className="btn primary" onClick={() => void commit({ ...run, phase: 'spar' })}>
                Play on against nf3
              </button>
            )}
            <button type="button" className="btn" onClick={() => setAttempt((a) => a + 1)}>
              {opening ? 'Restart line' : 'Try again'}
            </button>
            <button type="button" className="btn" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
              Flip board
            </button>
          </div>
        </section>

        <MoveList sans={state?.history.map((m) => m.san) ?? []} />

        <details className="panel plan">
          <summary>
            <h2>A four-week plan</h2>
          </summary>
          <ol className="small">
            <li>
              <b>Week 1.</b> Learn every line with the moves shown. Read the comment under the board at each key move.
            </li>
            <li>
              <b>Week 2.</b> Drill from memory. Lines you get right come back after 1, 3, 7, 14 and 30 days; a mistake
              sends a line back to the start.
            </li>
            <li>
              <b>Week 3.</b> When a line ends, play on against nf3 to practise the middlegame plan.
            </li>
            <li>
              <b>Week 4.</b> Drill what's due every day with the recall clock on, until everything is learned. Do the
              endgames once a week.
            </li>
          </ol>
          <p className="small muted">
            Play 5+3 or 10+0 while you learn, not 3+2, so you have time to recall the lines. Progress is kept in this
            browser only.
          </p>
        </details>
      </aside>
    </main>
  );
}

function advance(run: Run, uci: string): Run {
  const moves = [...run.moves, uci];
  return {
    ...run,
    moves,
    missed: false,
    revealed: false,
    wrong: null,
    phase: moves.length >= run.line.length ? 'done' : 'line',
  };
}

function countMiss(run: Run): Run {
  return run.drill && !run.missed ? { ...run, mistakes: run.mistakes + 1, missed: true } : run;
}

function reveal(run: Run): Run {
  return { ...countMiss(run), revealed: true };
}

function statusLine({
  run,
  state,
  side,
  yourTurn,
  expected,
  opening,
}: {
  run: Run | null;
  state: GameState | null;
  side: Color;
  yourTurn: boolean;
  expected: string | undefined;
  opening: boolean;
}): string {
  if (!run || !state) return 'Setting up…';
  const ply = run.moves.length;
  switch (run.phase) {
    case 'line': {
      if (!yourTurn || !expected) return ' ';
      const san = run.sans[ply];
      if (run.wrong && run.revealed) return `${run.wrong} isn't the line. It plays ${san}.`;
      if (run.revealed) return `The line plays ${san}.`;
      if (run.wrong) return `${run.wrong} isn't the line. Try again.`;
      return run.drill ? 'Your move. What does the line play?' : `Your move: play ${san}.`;
    }
    case 'done': {
      const m = run.mistakes;
      if (!run.drill) return 'Line complete. Drill it from memory next.';
      return m === 0
        ? 'Line complete from memory, no mistakes.'
        : `Line complete with ${m} ${m === 1 ? 'mistake' : 'mistakes'}. It comes back for review.`;
    }
    case 'spar':
      if (state.status !== 'playing') return ' ';
      if (yourTurn) return opening ? 'Your move against nf3.' : 'Your move.';
      return 'nf3 is thinking…';
    case 'over':
      switch (state.status) {
        case 'checkmate':
          return state.turn === side ? 'Checkmate. nf3 wins.' : opening ? 'Checkmate. You win.' : 'Checkmate. Done.';
        case 'stalemate':
          return state.turn === side ? 'Stalemate. Draw.' : 'Stalemate: no legal move for nf3. Draw.';
        case 'repetition':
          return 'Draw by threefold repetition.';
        case 'fifty-moves':
          return 'Draw by the fifty-move rule.';
        case 'insufficient-material':
          return 'Draw: no mating material left.';
        default:
          return ' ';
      }
  }
}
