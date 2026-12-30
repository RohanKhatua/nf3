// Imports finished games and goes over them with nf3.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  fetchLichessGame,
  fetchLichessUser,
  ImportError,
  prepare,
  readGames,
  readInput,
  type ImportedGame,
} from '../analyse/import';
import { gradeMoves, GRADES, nextMistake, type PositionEval } from '../analyse/review';
import { loadGames, saveGames, withGame } from '../analyse/store';
import { useReview } from '../analyse/useReview';
import { Board, type Arrow } from '../components/Board';
import { EvalGraph } from '../components/EvalGraph';
import { LinesPanel } from '../components/LinesPanel';
import { MoveList } from '../components/MoveList';
import { PlayerBar } from '../components/PlayerBar';
import type { Color } from '../engine/bridge';
import { EngineClient } from '../engine/client';
import { positionKey, useAnalysis } from '../engine/useAnalysis';
import { useGameState } from '../engine/useGameState';
import { firstPly, formatLine } from '../lib/chess';
import type { PgnGame } from '../live/broadcast';

/** Games listed from one file; more would only slow the page down. */
const LISTED = 200;
const MAX_FILE = 20e6;

const shownResult = (result: string) => (result === '1/2-1/2' ? '½-½' : result);

interface Props {
  /** A saved game to show; none for the import page. */
  gameId?: string;
  onOpen: (id?: string) => void;
}

export function Analyse({ gameId, onOpen }: Props) {
  const [games, setGames] = useState(loadGames);

  // Storage is read again before each write, so another tab's games aren't lost.
  const add = useCallback(
    (game: ImportedGame) => {
      saveGames(withGame(loadGames(), game));
      setGames((gs) => withGame(gs, game));
      onOpen(game.id);
    },
    [onOpen],
  );
  const onEval = useCallback(
    (index: number, e: PositionEval) => {
      const update = (gs: ImportedGame[]) =>
        gs.map((g) => (g.id === gameId ? { ...g, evals: g.evals.with(index, e) } : g));
      saveGames(update(loadGames()));
      setGames(update);
    },
    [gameId],
  );

  const game = gameId ? games.find((g) => g.id === gameId) : undefined;
  if (game) return <Review key={game.id} game={game} onEval={onEval} onBack={() => onOpen()} />;
  return <Import key={gameId ?? ''} games={games} missing={!!gameId} onImport={add} onOpen={onOpen} />;
}

function Import({
  games,
  missing,
  onImport,
  onOpen,
}: {
  games: readonly ImportedGame[];
  missing: boolean;
  onImport: (g: ImportedGame) => void;
  onOpen: (id: string) => void;
}) {
  const [rules] = useState(() => new EngineClient());
  const [text, setText] = useState('');
  const [user, setUser] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    missing ? "That game isn't saved in this browser. Import it again to analyse it." : null,
  );
  const [found, setFound] = useState<PgnGame[]>([]);
  const [dropping, setDropping] = useState(false);
  const job = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      job.current?.abort();
      rules.dispose();
    },
    [rules],
  );

  /** Runs one import at a time; a newer one replaces it. */
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    job.current?.abort();
    const ctl = new AbortController();
    job.current = ctl;
    setBusy(true);
    setError(null);
    try {
      await work(ctl.signal);
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (!(e instanceof ImportError)) console.error(e);
      setError(e instanceof ImportError ? e.message : 'Something went wrong importing that game.');
    } finally {
      if (job.current === ctl) setBusy(false);
    }
  }

  async function open(pgn: PgnGame, signal: AbortSignal) {
    const game = await prepare(pgn, (fen, sans) => rules.request<'san'>({ type: 'san', fen, sans: [...sans] }));
    if (!signal.aborted) onImport(game);
  }

  /** One game opens; several are listed to choose from. */
  async function take(pgns: PgnGame[], signal: AbortSignal) {
    if (signal.aborted) return;
    setFound(pgns.length > 1 ? pgns : []);
    if (pgns.length === 0) throw new ImportError('There are no games in that.');
    if (pgns.length === 1) await open(pgns[0]!, signal);
  }

  function submitText(e: FormEvent) {
    e.preventDefault();
    void run(async (signal) => {
      const input = readInput(text);
      await take(input.kind === 'pgn' ? readGames(input.text) : await fetchLichessGame(input.id, signal), signal);
    });
  }

  function submitUser(e: FormEvent) {
    e.preventDefault();
    void run(async (signal) => {
      const name = user.trim().replace(/^@/, '');
      if (!/^[\w-]{2,30}$/.test(name)) throw new ImportError('Enter a Lichess username.');
      const list = await fetchLichessUser(name, signal);
      if (!signal.aborted) setFound(list);
    });
  }

  const readFile = (file: File) =>
    run(async (signal) => {
      if (file.size > MAX_FILE) throw new ImportError('That file is over 20 MB. Split it into smaller ones first.');
      await take(readGames(await file.text()), signal);
    });

  function drop(e: DragEvent) {
    e.preventDefault();
    setDropping(false);
    const file = e.dataTransfer.files[0];
    if (file) void readFile(file);
  }

  return (
    <main className="layout">
      <div
        className={`import${dropping ? ' dropping' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={drop}
      >
        <div className="intro">
          <h1>Analyse your games</h1>
          <p className="muted">
            Import a finished game and nf3 goes over every move in your browser, showing where it was won and lost.
          </p>
        </div>
        <form className="field" onSubmit={submitText}>
          <label className="field-label" htmlFor="pgn">
            PGN or Lichess game link
          </label>
          <textarea
            id="pgn"
            className="input"
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="1. e4 e5 2. Nf3 … or lichess.org/…"
            spellCheck={false}
            aria-describedby={error ? 'import-error' : undefined}
          />
          <div className="actions">
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Importing…' : 'Analyse'}
            </button>
            <label className="btn file">
              Choose a PGN file
              <input
                type="file"
                accept=".pgn,.txt,application/x-chess-pgn,text/plain"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void readFile(file);
                }}
              />
            </label>
            <span className="muted small drop-hint">or drop one here</span>
          </div>
        </form>
        <form className="field" onSubmit={submitUser}>
          <label className="field-label" htmlFor="lichess-user">
            Or a Lichess player's recent games
          </label>
          <div className="follow">
            <input
              id="lichess-user"
              className="input"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="Lichess username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <button type="submit" className="btn" disabled={busy}>
              Find games
            </button>
          </div>
        </form>
        {error && (
          <p id="import-error" className="small bad" role="alert">
            {error}
          </p>
        )}
        {found.length > 0 && (
          <div className="field">
            <span className="field-label">
              {found.length > LISTED ? `The first ${LISTED} of ${found.length} games` : `${found.length} games`}. Pick
              one to analyse.
            </span>
            <ul className="events found" aria-label="Games found">
              {found.slice(0, LISTED).map((g, i) => (
                <li key={i}>
                  <button type="button" onClick={() => void run((signal) => open(g, signal))}>
                    <span className="event-name">
                      {g.headers.White ?? '?'} – {g.headers.Black ?? '?'}
                    </span>
                    <span className="event-round">
                      {g.headers.Date && !g.headers.Date.includes('?') ? `${g.headers.Date} · ` : ''}
                      {shownResult(g.result)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <aside className="side">
        <section className="panel" aria-labelledby="saved-title">
          <header className="panel-head">
            <h2 id="saved-title">Your games</h2>
          </header>
          {games.length === 0 ? (
            <p className="muted small">Games you import are kept here, in this browser only.</p>
          ) : (
            <>
              <ul className="events" aria-label="Games analysed">
                {games.map((g) => (
                  <li key={g.id}>
                    <button type="button" onClick={() => onOpen(g.id)}>
                      <span className="event-name">
                        {g.white.name} – {g.black.name}
                      </span>
                      <span className="event-round">{shownResult(g.result)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted small">The last 20 are kept, in this browser only.</p>
            </>
          )}
        </section>
      </aside>
    </main>
  );
}

function Review({
  game,
  onEval,
  onBack,
}: {
  game: ImportedGame;
  onEval: (index: number, e: PositionEval) => void;
  onBack: () => void;
}) {
  const { startFen, moves, sans, evals } = game;
  const failed = useReview(game, onEval);
  const [rules] = useState(() => new EngineClient());
  useEffect(() => () => rules.dispose(), [rules]);
  const [orientation, setOrientation] = useState<Color>('w');
  const [ply, setPly] = useState(0);
  const total = moves.length;
  const first = firstPly(startFen);

  const shownMoves = useMemo(() => moves.slice(0, ply), [moves, ply]);
  const shown = useGameState(rules, startFen, shownMoves);
  const state = shown?.state ?? null;
  const current = shown?.key === positionKey(startFen, shownMoves);
  // A draw by repetition may have been played on from; only the end of the game has nothing to search.
  const over = !!state && state.status !== 'playing' && (ply === total || state.moves.length === 0);
  const { analysis } = useAnalysis(state && current && !over ? startFen : null, shownMoves);
  const lines = analysis?.lines ?? [];
  const arrows: Arrow[] = lines.flatMap((l, rank) =>
    l?.pv[0] ? [{ from: l.pv[0].slice(0, 2), to: l.pv[0].slice(2, 4), rank }] : [],
  );

  const judged = useMemo(() => gradeMoves({ startFen, moves }, evals), [startFen, moves, evals]);
  const done = evals.filter((e) => e).length;
  const finished = done === evals.length;
  const next = nextMistake(judged, ply);
  const judgement = ply > 0 ? judged[ply - 1] : null;
  const label = (p: number) =>
    p === 0 ? 'Start' : formatLine([sans[p - 1]! + (judged[p - 1]?.mark ?? '')], first + p - 1);

  // ← and → step through the game.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, p - 1));
      else if (e.key === 'ArrowRight') setPly((p) => Math.min(total, p + 1));
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [total]);

  const top: Color = orientation === 'w' ? 'b' : 'w';
  const playerOf = (c: Color) => (c === 'w' ? game.white : game.black);
  const about = [shownResult(game.result), game.event, game.date].filter((s) => s && s !== '*').join(' · ');

  return (
    <main className="layout">
      <div className="play watching reviewing">
        <h1 className="watch-title">
          {game.white.name} – {game.black.name}
        </h1>
        <PlayerBar player={playerOf(top)} color={top} />
        {state ? (
          <Board
            fen={state.fen}
            orientation={orientation}
            legal={[]}
            lastMove={shownMoves.at(-1)}
            check={state.check}
            onMove={() => {}}
            arrows={arrows}
          />
        ) : (
          <div className="board-wrap">
            <div className="board placeholder" />
          </div>
        )}
        <PlayerBar player={playerOf(orientation)} color={orientation} />
        <div className="actions stepper">
          <button type="button" className="btn" disabled={ply === 0} onClick={() => setPly(ply - 1)} aria-label="Previous move">
            ←
          </button>
          <button type="button" className="btn" disabled={ply === total} onClick={() => setPly(ply + 1)} aria-label="Next move">
            →
          </button>
          <button type="button" className="btn primary" disabled={next === null} onClick={() => next !== null && setPly(next)}>
            Next mistake
          </button>
          <button type="button" className="btn" onClick={() => setOrientation(top)}>
            Flip board
          </button>
        </div>
        <div className="review-verdict">
          <p className="status" role="status">
            {label(ply)}
            {judgement
              ? `: ${judgement.label.toLowerCase()}, ${judgement.before} → ${judgement.after}`
              : evals[ply] && ` (${evals[ply].text})`}
          </p>
          {judgement && judgement.line.length > 0 && (
            <p className="note">
              nf3 preferred <strong>{formatLine(judgement.line, first + ply - 1)}</strong>
            </p>
          )}
        </div>
        {about && <p className="muted small about">{about}</p>}
      </div>

      <aside className="side">
        <section className="panel" aria-labelledby="report-title">
          <header className="panel-head">
            <h2 id="report-title">Report</h2>
            <span className={`pulse${finished || failed ? '' : ' on'}`}>
              {failed ? 'stopped' : finished ? 'done' : `${done} of ${evals.length}`}
            </span>
          </header>
          {!finished && !failed && (
            <progress className="progress" value={done} max={evals.length} aria-label="Positions analysed" />
          )}
          {failed && <p className="small bad">nf3 stopped before the end: {failed}</p>}
          <EvalGraph evals={evals} judged={judged} ply={ply} label={label} onSelect={setPly} />
          <table className="tally">
            <thead>
              <tr>
                <td />
                {GRADES.map((g) => (
                  <th key={g.grade} scope="col">
                    {g.plural}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(['w', 'b'] as const).map((c) => (
                <tr key={c}>
                  <th scope="row">
                    <span className={`swatch ${c}`} /> {c === 'w' ? 'White' : 'Black'}
                  </th>
                  {GRADES.map((g) => (
                    <td key={g.grade}>{judged.filter((j) => j?.color === c && j.grade === g.grade).length}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="actions">
            <button type="button" className="btn" onClick={onBack}>
              Analyse another game
            </button>
            {game.url && (
              <a className="btn" href={game.url} target="_blank" rel="noreferrer">
                Open on Lichess
              </a>
            )}
          </div>
        </section>
        <MoveList
          sans={sans}
          current={ply - 1}
          onSelect={setPly}
          marks={judged.map((j) => j?.mark)}
          first={first}
        />
        <LinesPanel
          lines={lines}
          turn={state?.turn ?? 'w'}
          ply={first + ply}
          thinking={!!analysis?.thinking}
          note={over ? 'The game is over in this position.' : undefined}
        />
      </aside>
    </main>
  );
}
