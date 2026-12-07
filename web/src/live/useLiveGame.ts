// Follows one Lichess game, or a TV channel from game to game, and keeps the
// moves, clocks and result in React state.
import { useEffect, useReducer } from 'react';
import {
  LichessError,
  streamGame,
  tvGame,
  withPromotion,
  type GameMeta,
  type Result,
  type StreamEvent,
  type TvChannel,
} from './lichess';
import type { LichessSource } from './source';

export interface LiveGame {
  phase: 'connecting' | 'live' | 'ended' | 'error';
  game: GameMeta | null;
  /** FEN the moves start from (the standard start unless the game was set up). */
  startFen: string | null;
  /** UCI moves from `startFen`. */
  moves: string[];
  /** The latest position's FEN, as Lichess sent it. */
  fen: string | null;
  /** Seconds left for each side, as of `at` (performance.now()). */
  clock: { w: number; b: number; at: number } | null;
  result: Result | null;
  error: string | null;
}

type Action =
  | { type: 'connecting' }
  | { type: 'events'; events: StreamEvent[]; at: number }
  | { type: 'error'; message: string };

export const initialLive: LiveGame = {
  phase: 'connecting',
  game: null,
  startFen: null,
  moves: [],
  fen: null,
  clock: null,
  result: null,
  error: null,
};

export function liveReducer(state: LiveGame, action: Action): LiveGame {
  switch (action.type) {
    case 'connecting':
      return { ...state, phase: 'connecting', error: null };
    case 'error':
      return { ...state, phase: 'error', error: action.message };
    case 'events': {
      let next = state;
      for (const e of action.events) {
        if (e.type === 'game') {
          // A new game, or the same one again after a reconnect: its positions are replayed from the start.
          const same = next.game?.id === e.game.id;
          next = same ? { ...next, game: e.game, phase: 'live' } : { ...initialLive, phase: 'live', game: e.game };
        } else if (e.type === 'position') {
          const { fen, lm, wc, bc } = e.position;
          const moves = lm === undefined ? [] : [...next.moves, withPromotion(lm, next.fen, fen)];
          next = {
            ...next,
            fen,
            startFen: lm === undefined ? fen : next.startFen,
            moves,
            clock: wc !== undefined && bc !== undefined ? { w: wc, b: bc, at: action.at } : next.clock,
          };
        } else {
          next = { ...next, phase: 'ended', result: e.result };
        }
      }
      return next;
    }
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** How long a finished TV game stays up before the next one. */
const RESULT_PAUSE_MS = 6000;

/** Follows `source`; null to stay idle. */
export function useLiveGame(source: LichessSource | null): LiveGame {
  const [state, dispatch] = useReducer(liveReducer, initialLive);
  // Plain strings, so a new but equal `source` object doesn't reconnect.
  const kind = source?.kind ?? null;
  const ref = source === null ? null : source.kind === 'tv' ? source.channel : source.id;

  useEffect(() => {
    if (kind === null || ref === null) return;
    const id: string = ref;
    const ctl = new AbortController();
    const { signal } = ctl;

    /** Streams `id` until it ends (true) or the connection drops (false). */
    async function follow(id: string): Promise<boolean> {
      for await (const events of streamGame(id, signal)) {
        dispatch({ type: 'events', events, at: performance.now() });
        if (events.some((e) => e.type === 'end')) return true;
      }
      return false;
    }

    async function run() {
      let current: string | null = null;
      let lastTv: string | null = null;
      let failures = 0;
      dispatch({ type: 'connecting' });
      while (!signal.aborted) {
        try {
          if (!current) {
            if (kind === 'game') current = id;
            else {
              const next = await tvGame(id as TvChannel, signal);
              // Lichess TV takes a moment to pick the next game.
              if (next === lastTv) {
                await sleep(3000, signal);
                continue;
              }
              current = lastTv = next;
            }
          }
          const ended = await follow(current);
          failures = 0;
          if (ended) {
            if (kind === 'game') return;
            await sleep(RESULT_PAUSE_MS, signal);
            current = null;
            dispatch({ type: 'connecting' });
          }
          // Otherwise the connection dropped mid-game: reconnect to the same game.
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof LichessError || ++failures > 5) {
            dispatch({ type: 'error', message: e instanceof Error ? e.message : String(e) });
            return;
          }
          await sleep(1000 * 2 ** failures, signal);
        }
      }
    }

    run().catch(() => {
      // Aborted: the source changed or the page left.
    });
    return () => ctl.abort();
  }, [kind, ref]);

  return state;
}
