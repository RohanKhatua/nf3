// Follows a live Lichess game or broadcast and shows nf3's best lines for each position.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Board, type Arrow } from '../components/Board';
import { LinesPanel, type Verdict } from '../components/LinesPanel';
import { MoveList } from '../components/MoveList';
import type { Color, GameState } from '../engine/bridge';
import { Cancelled, EngineClient } from '../engine/client';
import { fromPositionKey, positionKey, useAnalysis } from '../engine/useAnalysis';
import { formatClock, formatLine, formatScore, whiteScore } from '../lib/chess';
import { featuredBroadcast, liveBroadcasts, type BroadcastSummary } from '../live/broadcast';
import { gameUrl, resultText, TV_CHANNELS, type Player } from '../live/lichess';
import { sourceFromLink, type Source } from '../live/source';
import { useBroadcast } from '../live/useBroadcast';
import { useLiveGame } from '../live/useLiveGame';

/** The position after `moves`, from the rules engine. */
function useGameState(client: EngineClient, fen: string | null, moves: readonly string[]) {
  const [result, setResult] = useState<{ key: string; state: GameState | null; error?: string } | null>(null);
  const key = fen === null ? null : positionKey(fen, moves);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    client
      .request<'state'>({ type: 'state', ...fromPositionKey(key) })
      .then((res) => live && setResult({ key, state: res.state }))
      .catch((e) => {
        if (live && !(e instanceof Cancelled)) setResult({ key, state: null, error: String(e) });
      });
    return () => {
      live = false;
    };
  }, [key, client]);
  // Keep showing the last position until the next one is ready, so the board doesn't blink.
  return result;
}

/** performance.now(), refreshed while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

function PlayerBar({
  player,
  color,
  seconds,
  running,
}: {
  player?: Player;
  color: Color;
  seconds?: number;
  running: boolean;
}) {
  return (
    <div className={`player${running ? ' to-move' : ''}`}>
      <span className={`swatch ${color}`} aria-label={color === 'w' ? 'White' : 'Black'} />
      <span className="player-name">
        {player?.title && <span className="title">{player.title}</span>}
        {player?.name ?? '…'}
        {player?.rating !== undefined && <span className="muted"> {player.rating}</span>}
      </span>
      {seconds !== undefined && <span className="clock">{formatClock(seconds)}</span>}
    </div>
  );
}

/** Live broadcasts, fetched once; null while loading, [] if there are none or Lichess can't be reached. */
function useBroadcastList(): BroadcastSummary[] | null {
  const [list, setList] = useState<BroadcastSummary[] | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    liveBroadcasts(ctl.signal)
      .then(setList)
      .catch(() => {
        if (!ctl.signal.aborted) setList([]);
      });
    return () => ctl.abort();
  }, []);
  return list;
}

const SHOWN_BROADCASTS = 6;

interface Props {
  source: Source;
  /** `replace` when the source only resolves the current one (featured to the actual event). */
  onSource: (s: Source, replace?: boolean) => void;
}

export function Watch({ source, onSource }: Props) {
  const [rules] = useState(() => new EngineClient());
  const broadcasts = useBroadcastList();
  const lichess = useLiveGame(source.kind === 'tv' || source.kind === 'game' ? source : null);
  const bc = useBroadcast(source.kind === 'broadcast' ? source : null, rules);
  const live = source.kind === 'broadcast' ? bc.live : lichess;

  // "Watch live" opens the biggest broadcast being played, else Lichess TV.
  useEffect(() => {
    if (source.kind !== 'featured' || broadcasts === null) return;
    const top = featuredBroadcast(broadcasts);
    onSource(top ? { kind: 'broadcast', round: top.roundId } : { kind: 'tv', channel: 'best' }, true);
  }, [source.kind, broadcasts, onSource]);

  const [orientation, setOrientation] = useState<Color>('w');
  // Moves shown, when looking back; null follows the game.
  const [view, setView] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  const gameId = live.game?.id;
  const [seenGame, setSeenGame] = useState(gameId);
  if (seenGame !== gameId) {
    setSeenGame(gameId);
    setView(null);
  }

  const playable = !live.game || live.game.variant === 'standard' || live.game.variant === 'fromPosition';
  const startFen = playable ? live.startFen : null;
  const total = live.moves.length;
  const shownPly = view === null ? total : Math.min(view, total);
  const shownMoves = useMemo(() => live.moves.slice(0, shownPly), [live.moves, shownPly]);

  const full = useGameState(rules, startFen, live.moves);
  const shown = useGameState(rules, startFen, shownMoves);
  const state = shown?.state ?? null;
  const ruleError = full?.error ?? shown?.error;

  const analysable = !!state && state.status === 'playing' && shown?.key === positionKey(startFen ?? '', shownMoves);
  const { analysis, bests } = useAnalysis(analysable ? startFen : null, shownMoves);
  const lines = useMemo(() => analysis?.lines ?? [], [analysis]);

  const history = full?.state?.history ?? [];
  const sans = history.map((m) => m.san);
  const turn = state?.turn ?? 'w';

  const verdict = useMemo((): Verdict | null => {
    if (!startFen || shownPly === 0 || !sans[shownPly - 1]) return null;
    const before = bests.get(positionKey(startFen, shownMoves.slice(0, -1)));
    if (!before || before.san.length === 0) return null;
    const played = formatLine([sans[shownPly - 1]!], shownPly - 1);
    const mover: Color = turn === 'w' ? 'b' : 'w';
    const preferredScore = formatScore(whiteScore(before.score, mover));
    if (before.pv[0] === shownMoves.at(-1)) return { played };
    const now = lines[0];
    return {
      played,
      preferred: formatLine([before.san[0]!], shownPly - 1),
      preferredScore,
      playedScore: now ? formatScore(whiteScore(now.score, turn)) : undefined,
    };
  }, [startFen, shownPly, shownMoves, sans, bests, lines, turn]);

  const arrows: Arrow[] = lines.flatMap((l, rank) =>
    l?.pv[0] ? [{ from: l.pv[0].slice(0, 2), to: l.pv[0].slice(2, 4), rank }] : [],
  );

  // ← and → step through the game.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') setView((v) => Math.max(0, (v ?? total) - 1));
      else if (e.key === 'ArrowRight') setView((v) => (v === null || v + 1 >= total ? null : v + 1));
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [total]);

  const clockRunning = live.phase === 'live' && total >= 2 && !!live.clock;
  const now = useNow(clockRunning);
  const startTurn: Color = live.startFen?.split(' ')[1] === 'b' ? 'b' : 'w';
  const liveTurn: Color = total % 2 === 0 ? startTurn : startTurn === 'w' ? 'b' : 'w';
  const clockFor = (c: Color) => {
    if (!live.clock) return undefined;
    const base = live.clock[c];
    return clockRunning && c === liveTurn ? Math.max(0, base - (now - live.clock.at) / 1000) : base;
  };

  function follow(e: FormEvent) {
    e.preventDefault();
    const next = sourceFromLink(input);
    if (!next) {
      setInputError('Paste a Lichess game or broadcast link, like lichess.org/abcd1234, or a game ID.');
      return;
    }
    setInputError(null);
    setInput('');
    onSource(next);
  }

  const g = live.game;
  const top: Color = orientation === 'w' ? 'b' : 'w';
  const bottom: Color = orientation;
  const playerOf = (c: Color) => (c === 'w' ? g?.white : g?.black);

  let status: string;
  if (live.phase === 'error') status = live.error ?? 'Lost the connection to Lichess.';
  else if (!playable) status = `This is a ${g?.variant} game; nf3 only knows standard chess.`;
  else if (ruleError) status = `nf3 couldn't follow this game: ${ruleError}`;
  else if (live.phase === 'connecting' && !g) status = 'Connecting to Lichess…';
  else if (live.phase === 'connecting') status = 'Finding the next game on Lichess TV…';
  else if (live.phase === 'ended' && live.result) status = resultText(live.result);
  else if (g?.event) status = `Live · ${g.event}. ${turn === 'w' ? 'White' : 'Black'} to move.`;
  else
    status = `Live${g?.speed ? ` · ${g.speed[0]!.toUpperCase()}${g.speed.slice(1)}` : ''}${g?.rated ? ' · rated' : ''}. ${turn === 'w' ? 'White' : 'Black'} to move.`;

  const sourceLabel =
    source.kind === 'tv'
      ? `Lichess TV, ${TV_CHANNELS.find((c) => c.key === source.channel)?.label.toLowerCase()}`
      : source.kind === 'broadcast'
        ? `the ${bc.info?.tour ?? ''} broadcast on Lichess`
        : 'Lichess';
  const roundGames = source.kind === 'broadcast' ? (bc.info?.games ?? []) : [];
  const shownBroadcasts = (broadcasts ?? []).filter((b) => b.ongoing).slice(0, SHOWN_BROADCASTS);

  return (
    <main className="layout">
      <div className="play watching">
        <h1 className="watch-title">{g?.event || 'Live games from Lichess'}</h1>
        <PlayerBar
          player={playerOf(top)}
          color={top}
          seconds={clockFor(top)}
          running={clockRunning && liveTurn === top}
        />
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
        <PlayerBar
          player={playerOf(bottom)}
          color={bottom}
          seconds={clockFor(bottom)}
          running={clockRunning && liveTurn === bottom}
        />
        <p className="status" role="status">
          {status}
        </p>
        {view !== null && view < total && (
          <p className="small review">
            Looking back at {shownPly === 0 ? 'the start' : formatLine([sans[shownPly - 1] ?? ''], shownPly - 1)}. Use ←
            and → to step.{' '}
            <button type="button" className="link" onClick={() => setView(null)}>
              {live.phase === 'ended' ? 'Back to the end' : 'Back to live'}
            </button>
          </p>
        )}
        <p className="muted small about">
          Follow a top event or any game on Lichess as it's played. nf3 searches every new position in your browser and
          suggests its three best continuations, then tells you whether the move played was one of them.
        </p>
      </div>

      <aside className="side">
        <LinesPanel
          lines={lines}
          turn={turn}
          ply={shownPly}
          thinking={!!analysis?.thinking}
          note={state && state.status !== 'playing' ? 'The game is over in this position.' : undefined}
          verdict={verdict}
        />
        <section className="panel" aria-label="Game to follow">
          <div className="field">
            <span className="field-label">Live broadcasts</span>
            {broadcasts === null ? (
              <p className="muted small">Loading…</p>
            ) : shownBroadcasts.length === 0 ? (
              <p className="muted small">No over-the-board events are being played right now.</p>
            ) : (
              <ul className="events" aria-label="Live broadcasts">
                {shownBroadcasts.map((b) => {
                  const on = source.kind === 'broadcast' && source.round === b.roundId;
                  return (
                    <li key={b.roundId}>
                      <button
                        type="button"
                        className={on ? 'on' : ''}
                        aria-pressed={on}
                        onClick={() => onSource({ kind: 'broadcast', round: b.roundId })}
                      >
                        <span className="event-name">{b.tour}</span>
                        <span className="event-round">{b.round}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {roundGames.length > 1 && source.kind === 'broadcast' && (
            <div className="field">
              <span className="field-label">Boards in {bc.info?.round}</span>
              <ul className="events boards" aria-label="Boards">
                {roundGames.map((rg) => {
                  const on = rg.id === bc.chosen;
                  const result = bc.games.get(rg.id)?.pgn.result ?? rg.status;
                  return (
                    <li key={rg.id}>
                      <button
                        type="button"
                        className={on ? 'on' : ''}
                        aria-pressed={on}
                        onClick={() => onSource({ kind: 'broadcast', round: source.round, game: rg.id })}
                      >
                        <span className="event-name">
                          {rg.white.name} – {rg.black.name}
                        </span>
                        <span className="event-round">{result === '*' ? 'live' : result}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="field">
            <span className="field-label">Lichess TV</span>
            <div className="chips" role="radiogroup" aria-label="Lichess TV channel">
              {TV_CHANNELS.map((c) => {
                const on = source.kind === 'tv' && source.channel === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? 'on' : ''}
                    onClick={() => onSource({ kind: 'tv', channel: c.key })}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>
          <form className="field" onSubmit={follow}>
            <label className="field-label" htmlFor="game-ref">
              Or follow a game or broadcast
            </label>
            <div className="follow">
              <input
                id="game-ref"
                className="input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="lichess.org/… or game ID"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!inputError}
                aria-describedby={inputError ? 'game-ref-error' : undefined}
              />
              <button type="submit" className="btn primary">
                Follow
              </button>
            </div>
            {inputError && (
              <p id="game-ref-error" className="small bad">
                {inputError}
              </p>
            )}
          </form>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
              Flip board
            </button>
            {g && (
              <a className="btn" href={g.url ?? gameUrl(g.id)} target="_blank" rel="noreferrer">
                Open on Lichess
              </a>
            )}
          </div>
          <p className="muted small">From {sourceLabel}, through its public API.</p>
        </section>
        <MoveList sans={sans} current={shownPly - 1} onSelect={(p) => setView(p >= total ? null : p)} />
      </aside>
    </main>
  );
}
