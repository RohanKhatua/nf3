// Runs nf3 on a position for its best few lines, on its own worker so the
// game's rules never wait behind a search. A new position stops the old
// search (the worker is restarted) and starts again.
import { useEffect, useRef, useState } from 'react';
import type { SearchInfo } from './bridge';
import { Cancelled, EngineClient } from './client';

export interface Analysis {
  /** The position these lines are for, as start FEN plus moves. */
  key: string;
  /** Best first; each is the latest depth that line finished. */
  lines: SearchInfo[];
  thinking: boolean;
}

export const LINES = 3;
const ANALYSIS_MS = 8000;
const MAX_DEPTH = 40;
/** Positions whose best line is remembered, for comparing with the move played. */
const REMEMBERED = 2000;

/** One string for a position (start FEN plus moves), so effects can depend on it. */
export const positionKey = (fen: string, moves: readonly string[]) => `${fen}|${moves.join(' ')}`;

export function fromPositionKey(key: string): { fen: string; moves: string[] } {
  const bar = key.indexOf('|');
  const moves = key.slice(bar + 1);
  return { fen: key.slice(0, bar), moves: moves ? moves.split(' ') : [] };
}

/**
 * Analyses `moves` from `fen`; pass `fen` null to stay idle. Also returns
 * the deepest best line found so far for every position analysed, by
 * `positionKey`.
 */
export function useAnalysis(
  fen: string | null,
  moves: readonly string[],
): { analysis: Analysis | null; bests: ReadonlyMap<string, SearchInfo> } {
  const [client] = useState(() => new EngineClient());
  const busy = useRef(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [bests, setBests] = useState<ReadonlyMap<string, SearchInfo>>(() => new Map());
  const key = fen === null ? null : positionKey(fen, moves);

  useEffect(() => () => client.dispose(), [client]);

  useEffect(() => {
    if (key === null) return;
    const { fen, moves } = fromPositionKey(key);
    if (busy.current) client.restart();
    busy.current = true;
    let live = true;
    client
      .request<'search'>(
        { type: 'search', fen, moves, ms: ANALYSIS_MS, maxDepth: MAX_DEPTH, lines: LINES },
        (info) => {
          if (!live) return;
          setAnalysis((a) => {
            // Lines of one depth arrive best first; a later line keeps its last depth until it's replaced.
            const lines = a?.key === key ? [...a.lines] : [];
            lines[info.line - 1] = info;
            return { key, lines, thinking: true };
          });
          if (info.line === 1) {
            setBests((m) => {
              const next = new Map(m.size >= REMEMBERED ? [] : m);
              return next.set(key, info);
            });
          }
        },
      )
      .catch((e) => {
        if (!(e instanceof Cancelled)) console.error(e);
      })
      .finally(() => {
        if (!live) return;
        busy.current = false;
        setAnalysis((a) => ({ key, lines: a?.key === key ? a.lines : [], thinking: false }));
      });
    return () => {
      live = false;
    };
  }, [key, client]);

  if (key === null) return { analysis: null, bests };
  // Until the first line arrives, the new position shows as being searched.
  return { analysis: analysis?.key === key ? analysis : { key, lines: [], thinking: true }, bests };
}
