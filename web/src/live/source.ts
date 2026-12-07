// What the Watch page follows, and how that's written in the URL.
import { parseRoundRef } from './broadcast';
import { isTvChannel, parseGameRef, type TvChannel } from './lichess';

export type LichessSource = { kind: 'tv'; channel: TvChannel } | { kind: 'game'; id: string };
export interface BroadcastSource {
  kind: 'broadcast';
  round: string;
  /** A game in the round; by default the first one still being played. */
  game?: string;
}
/** The biggest live broadcast if there is one (a world championship, say), else Lichess TV. */
export type FeaturedSource = { kind: 'featured' };
export type Source = LichessSource | BroadcastSource | FeaturedSource;

/** `?watch` (featured), `?watch=<channel>`, `?game=<id>`, `?round=<id>&board=<id>`; null for none. */
export function sourceFromQuery(search: string): Source | null {
  const q = new URLSearchParams(search);
  const round = parseRoundRef(q.get('round') ?? '');
  if (round) {
    const board = q.get('board');
    return { kind: 'broadcast', round, game: board && /^[A-Za-z0-9]{8}$/.test(board) ? board : undefined };
  }
  const game = parseGameRef(q.get('game') ?? '');
  if (game) return { kind: 'game', id: game };
  if (!q.has('watch')) return null;
  const channel = q.get('watch') ?? '';
  return isTvChannel(channel) ? { kind: 'tv', channel } : { kind: 'featured' };
}

export function sourceQuery(source: Source): string {
  switch (source.kind) {
    case 'featured':
      return '?watch';
    case 'tv':
      return `?watch=${source.channel}`;
    case 'game':
      return `?game=${source.id}`;
    case 'broadcast':
      return `?round=${source.round}${source.game ? `&board=${source.game}` : ''}`;
  }
}

/** A Lichess game or broadcast link (or a bare game ID) as a source. */
export function sourceFromLink(input: string): Source | null {
  const s = input.trim();
  if (/lichess\.org\/broadcast\//.test(s)) {
    const m = /lichess\.org\/broadcast\/[^/]+\/[^/]+\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/.exec(s);
    return m ? { kind: 'broadcast', round: m[1]!, game: m[2] } : null;
  }
  const id = parseGameRef(s);
  return id ? { kind: 'game', id } : null;
}
