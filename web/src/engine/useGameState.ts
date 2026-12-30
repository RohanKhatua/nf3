import { useEffect, useState } from 'react';
import type { GameState } from './bridge';
import { Cancelled, type EngineClient } from './client';
import { fromPositionKey, positionKey } from './useAnalysis';

/** The position after `moves`, from the rules engine. */
export function useGameState(client: EngineClient, fen: string | null, moves: readonly string[]) {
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
