// Runs nf3 over a whole game on its own worker, one position after another.
import { useEffect, useRef, useState } from 'react';
import type { SearchInfo } from '../engine/bridge';
import { Cancelled, EngineClient } from '../engine/client';
import type { ImportedGame } from './import';
import { evaluateGame, type PositionEval } from './review';

const POSITION_MS = 500;
const MAX_DEPTH = 40;

/**
 * Evaluates the positions of `game` that aren't yet, calling `onEval` for
 * each. Stops when the page leaves or the game changes; returns what went
 * wrong, if anything did.
 */
export function useReview(game: ImportedGame, onEval: (index: number, e: PositionEval) => void): string | null {
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ game, onEval });
  useEffect(() => {
    latest.current = { game, onEval };
  });

  useEffect(() => {
    const { game } = latest.current;
    if (game.evals.every((e) => e)) return;
    const client = new EngineClient();
    let live = true;
    evaluateGame(
      game,
      game.evals,
      async (fen, moves) => {
        let info: SearchInfo | null = null;
        const { state } = await client.request<'search'>(
          { type: 'search', fen, moves: [...moves], ms: POSITION_MS, maxDepth: MAX_DEPTH },
          (i) => (info = i),
        );
        return { info, state };
      },
      (i, e) => live && latest.current.onEval(i, e),
    ).catch((e) => {
      if (live && !(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      live = false;
      client.dispose();
    };
  }, [game.id]);

  return error;
}
