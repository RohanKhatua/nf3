// Follows a Lichess broadcast round and presents its chosen game the same way
// as a Lichess game (see useLiveGame), so the Watch page can show either.
import { useEffect, useMemo, useState } from 'react';
import { START_FEN } from '../engine/bridge';
import { Cancelled, type EngineClient } from '../engine/client';
import {
  BroadcastError,
  lichessLink,
  pgnGameId,
  pgnResult,
  roundInfo,
  streamRound,
  type PgnGame,
  type RoundInfo,
} from './broadcast';
import type { Player } from './lichess';
import type { BroadcastSource } from './source';
import { initialLive, type LiveGame } from './useLiveGame';

interface Received {
  pgn: PgnGame;
  /** performance.now() when the latest move arrived, for running the clock. */
  at: number;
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

interface RoundState {
  round: string;
  info: RoundInfo | null;
  games: ReadonlyMap<string, Received>;
  error: string | null;
}

/** The round's games as they stream in, keyed by game ID. */
function useRound(roundId: string | null) {
  const [state, setState] = useState<RoundState | null>(null);

  useEffect(() => {
    if (!roundId) return;
    const ctl = new AbortController();
    const { signal } = ctl;
    // Updates for this round only; a late one for a previous round starts from scratch.
    const update = (f: (s: RoundState) => RoundState) =>
      setState((s) => f(s?.round === roundId ? s : { round: roundId, info: null, games: new Map(), error: null }));

    async function run(id: string) {
      let failures = 0;
      while (!signal.aborted) {
        try {
          const round = await roundInfo(id, signal);
          update((s) => ({ ...s, info: round }));
          const thinking = new Map(round.games.map((g) => [g.id, (g.thinkTime ?? 0) * 1000]));
          let first = true;
          for await (const batch of streamRound(id, signal)) {
            failures = 0;
            const now = performance.now();
            const fresh = first;
            first = false;
            update((s) => {
              const games = new Map(s.games);
              for (const pgn of batch) {
                const gid = pgnGameId(pgn.headers);
                if (!gid) continue;
                const old = s.games.get(gid);
                // A resent game with no new move keeps its clock running from the last move.
                const moved = !old || old.pgn.sans.length !== pgn.sans.length;
                const at = !moved ? old.at : fresh ? now - (thinking.get(gid) ?? 0) : now;
                games.set(gid, { pgn, at });
              }
              return { ...s, games };
            });
          }
          // The stream closed: the round is over, or Lichess dropped the connection.
          const after = await roundInfo(id, signal);
          update((s) => ({ ...s, info: after }));
          if (!after.ongoing) return;
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof BroadcastError || ++failures > 5) {
            const message = e instanceof Error ? e.message : String(e);
            update((s) => ({ ...s, error: message }));
            return;
          }
        }
        await sleep(2000 * 2 ** failures, signal);
      }
    }

    run(roundId).catch(() => {
      // Aborted: the source changed or the page left.
    });
    return () => ctl.abort();
  }, [roundId]);

  const current = state && state.round === roundId ? state : null;
  return { info: current?.info ?? null, games: current?.games ?? EMPTY, error: current?.error ?? null };
}

const EMPTY: ReadonlyMap<string, Received> = new Map();

/** UCI moves for a game's SAN moves, from the rules engine. */
function useUci(client: EngineClient, fen: string | null, sans: readonly string[] | null) {
  const key = fen === null || sans === null ? null : `${fen}|${sans.join(' ')}`;
  const [result, setResult] = useState<{ key: string; moves: string[]; error?: string } | null>(null);
  useEffect(() => {
    if (key === null) return;
    const bar = key.indexOf('|');
    const rest = key.slice(bar + 1);
    let live = true;
    client
      .request<'san'>({ type: 'san', fen: key.slice(0, bar), sans: rest ? rest.split(' ') : [] })
      .then((r) => live && setResult({ key, moves: r.moves, error: r.error }))
      .catch((e) => {
        if (live && !(e instanceof Cancelled)) setResult({ key, moves: [], error: String(e) });
      });
    return () => {
      live = false;
    };
  }, [key, client]);
  // Keep the last moves until the new ones are ready, so the board doesn't blink.
  return result;
}

function playerFrom(headers: Record<string, string>, side: 'White' | 'Black', fallback?: Player): Player {
  const elo = Number(headers[`${side}Elo`]);
  return {
    name: headers[side] ?? fallback?.name ?? '?',
    title: headers[`${side}Title`] ?? fallback?.title,
    rating: Number.isFinite(elo) && elo > 0 ? elo : fallback?.rating,
  };
}

export function useBroadcast(source: BroadcastSource | null, client: EngineClient) {
  const { info, games, error } = useRound(source?.round ?? null);

  // The game to show: the one asked for, else the first still being played, else the first.
  const ids = info?.games.map((g) => g.id) ?? [...games.keys()];
  const chosen =
    (source?.game && (games.has(source.game) || ids.includes(source.game)) ? source.game : undefined) ??
    ids.find((id) => (games.get(id)?.pgn.result ?? info?.games.find((g) => g.id === id)?.status) === '*') ??
    ids[0];
  const received = chosen ? games.get(chosen) : undefined;
  const pgn = received?.pgn ?? null;
  const startFen = pgn ? (pgn.headers.FEN ?? START_FEN) : null;
  const uci = useUci(client, startFen, pgn?.sans ?? null);

  const live = useMemo((): LiveGame => {
    if (!source) return initialLive;
    if (error) return { ...initialLive, phase: 'error', error };
    if (!pgn || !received || !chosen) return initialLive;
    const fromInfo = info?.games.find((g) => g.id === chosen);
    const result = pgnResult(pgn.result);
    // Each side's latest recorded clock; White's moves are the even plies when White starts.
    const blackStarts = startFen?.split(' ')[1] === 'b';
    const last = (white: boolean) => {
      for (let i = pgn.clocks.length - 1; i >= 0; i--) {
        if (((i % 2 === 0) !== blackStarts) === white && pgn.clocks[i] !== undefined) return pgn.clocks[i];
      }
      return undefined;
    };
    const w = last(true);
    const b = last(false);
    const converted = uci && uci.key.startsWith(`${startFen}|`) ? uci : null;
    return {
      phase: converted?.error ? 'error' : result ? 'ended' : 'live',
      game: {
        id: chosen,
        white: playerFrom(pgn.headers, 'White', fromInfo?.white),
        black: playerFrom(pgn.headers, 'Black', fromInfo?.black),
        variant: 'standard',
        event: [info?.tour ?? pgn.headers.Event, info?.round].filter(Boolean).join(', '),
        url: lichessLink(pgn.headers.GameURL) ?? lichessLink(info?.url),
      },
      startFen,
      moves: converted?.moves ?? [],
      fen: null,
      clock: w !== undefined && b !== undefined ? { w, b, at: received.at } : null,
      result,
      error: converted?.error ? `nf3 couldn't follow this game: ${converted.error}` : null,
    };
  }, [source, error, pgn, received, chosen, info, startFen, uci]);

  return { live, info, games, chosen };
}
