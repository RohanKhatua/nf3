import { useCallback, useEffect, useRef, useState } from 'react';
import { Board } from './components/Board';
import { EnginePanel } from './components/EnginePanel';
import { MoveList } from './components/MoveList';
import { Verify } from './components/Verify';
import { START_FEN, type Color, type GameState, type SearchInfo } from './engine/bridge';
import { Cancelled, EngineClient } from './engine/client';
import { statusText } from './lib/chess';
import knight from './pieces/wN.svg';

const THINK_TIMES = [
  { ms: 300, label: '0.3 s' },
  { ms: 1000, label: '1 s' },
  { ms: 3000, label: '3 s' },
] as const;

interface Game {
  moves: string[];
  state: GameState;
}

const turnAfter = (plies: number): Color => (plies % 2 === 0 ? 'w' : 'b');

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

export default function App() {
  const [client] = useState(() => new EngineClient());
  const [player, setPlayer] = useState<Color>('w');
  const [orientation, setOrientation] = useState<Color>('w');
  const [thinkMs, setThinkMs] = useState<number>(1000);
  // Read when a search starts, so changing it doesn't restart one.
  const thinkMsRef = useRef(thinkMs);
  const [game, setGame] = useState<Game | null>(null);
  const [info, setInfo] = useState<{ info: SearchInfo; turn: Color; ply: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped on every change to the game, so late replies from the worker are ignored.
  const gen = useRef(0);

  const commit = useCallback(
    async (moves: string[]) => {
      const mine = ++gen.current;
      try {
        const res = await client.request<'state'>({ type: 'state', fen: START_FEN, moves });
        if (mine === gen.current) setGame({ moves, state: res.state });
      } catch (e) {
        if (!(e instanceof Cancelled)) setError(String(e));
      }
    },
    [client],
  );

  useEffect(() => {
    const mine = gen.current;
    client
      .request<'state'>({ type: 'state', fen: START_FEN, moves: [] })
      .then((res) => {
        if (mine === gen.current) setGame({ moves: [], state: res.state });
      })
      .catch((e) => setError(String(e)));
  }, [client]);

  const engineToMove = game !== null && game.state.status === 'playing' && game.state.turn !== player;
  const thinking = engineToMove;

  useEffect(() => {
    if (!game || !engineToMove) return;
    const mine = gen.current;
    const turn = game.state.turn;
    const ply = game.moves.length;
    client
      .request<'search'>({ type: 'search', fen: START_FEN, moves: game.moves, ms: thinkMsRef.current }, (i) => {
        if (mine === gen.current) setInfo({ info: i, turn, ply });
      })
      .then((res) => {
        if (mine !== gen.current) return;
        if (res.result.best) void commit([...game.moves, res.result.best]);
      })
      .catch((e) => {
        if (mine !== gen.current) return;
        if (!(e instanceof Cancelled)) setError(String(e));
      });
  }, [game, engineToMove, client, commit]);

  function stopThinking() {
    if (thinking) client.restart();
  }

  function newGame(color: Color = player) {
    stopThinking();
    gen.current++;
    setPlayer(color);
    setOrientation(color);
    setInfo(null);
    setGame(null);
    void commit([]);
  }

  function undo() {
    if (!game || game.moves.length === 0) return;
    stopThinking();
    const moves = game.moves.slice(0, -1);
    while (moves.length > 0 && turnAfter(moves.length) !== player) moves.pop();
    setInfo(null);
    void commit(moves);
  }

  const state = game?.state;
  const canMove = !!state && state.status === 'playing' && state.turn === player && !thinking;
  const status = state ? statusText(state.status, state.turn, player) : 'Loading the engine…';
  const check = !!state?.check && state.status === 'playing';

  return (
    <div className="page">
      <header className="top">
        <a className="brand" href="/" aria-label="nf3, home">
          <img src={knight} alt="" width={28} height={28} />
          <span>nf3</span>
        </a>
        <nav>
          <a href="https://github.com/RohanKhatua/nf3">Source</a>
          <a href="https://rohankhatua.dev">rohankhatua.dev</a>
        </nav>
      </header>

      <main className="layout">
        <div className="play">
          <div className="intro">
            <h1>A chess engine in Rust, playing in your browser.</h1>
            <p className="muted">
              nf3 searches with alpha-beta and a transposition table, compiled to WebAssembly and running on your
              device. Nothing is sent to a server.
            </p>
          </div>
          {state ? (
            <Board
              fen={state.fen}
              orientation={orientation}
              legal={canMove ? state.moves.map((m) => m.uci) : []}
              lastMove={game?.moves.at(-1)}
              check={state.check}
              onMove={(uci) => game && void commit([...game.moves, uci])}
            />
          ) : (
            <div className="board-wrap">
              <div className="board placeholder" />
            </div>
          )}
          <p className={`status${check ? ' check' : ''}`} role="status">
            {check && state?.turn === player ? 'Check. ' : ''}
            {status}
          </p>
          {error && <p className="small bad">{error}</p>}
        </div>

        <aside className="side">
          <section className="panel" aria-label="Game">
            <Segmented
              label="Play as"
              value={player}
              options={[
                { value: 'w', label: 'White' },
                { value: 'b', label: 'Black' },
              ]}
              onChange={(c) => newGame(c)}
            />
            <Segmented
              label="Think time"
              value={thinkMs}
              options={THINK_TIMES.map((t) => ({ value: t.ms, label: t.label }))}
              onChange={(ms) => {
                setThinkMs(ms);
                thinkMsRef.current = ms;
              }}
            />
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => newGame()}>
                New game
              </button>
              <button type="button" className="btn" onClick={undo} disabled={!game || game.moves.length === 0}>
                Undo
              </button>
              <button type="button" className="btn" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
                Flip board
              </button>
            </div>
          </section>
          <EnginePanel info={info?.info ?? null} turn={info?.turn ?? 'w'} ply={info?.ply ?? 0} thinking={thinking} />
          <MoveList sans={state?.history.map((m) => m.san) ?? []} />
          <Verify />
        </aside>
      </main>

      <footer className="foot muted small">
        Built by <a href="https://rohankhatua.dev">Rohan Khatua</a>. The engine also speaks UCI, so it runs in any
        chess GUI. <a href="https://github.com/RohanKhatua/nf3#readme">How it works</a>.
      </footer>
    </div>
  );
}
