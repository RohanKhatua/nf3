// Following Lichess games: parsing the stream and folding it into game state.
import { describe, expect, it } from 'vitest';
import { fromPositionKey, positionKey } from '../src/engine/useAnalysis.ts';
import { formatClock } from '../src/lib/chess.ts';
import {
  ndjson,
  parseGameRef,
  withPromotion,
  parseStreamLine,
  resultText,
  type StreamEvent,
} from '../src/live/lichess.ts';
import { initialLive, liveReducer } from '../src/live/useLiveGame.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Lines as /api/stream/game/{id} sends them (trimmed).
const GAME_LINE = {
  id: 'Lq7cw24C',
  variant: { key: 'standard', name: 'Standard', short: 'Std' },
  speed: 'rapid',
  rated: true,
  players: {
    white: { user: { name: 'alice', id: 'alice' }, rating: 2571 },
    black: { user: { name: 'bob', title: 'FM', id: 'bob' }, rating: 2397 },
  },
};
const STREAM = [
  GAME_LINE,
  { fen: START, wc: 600, bc: 600 },
  { fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', lm: 'e2e4', wc: 600, bc: 600 },
  { fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', lm: 'c7c5', wc: 597, bc: 590 },
];

const events = (lines: unknown[]) => lines.map(parseStreamLine).filter((e): e is StreamEvent => e !== null);

describe('parseGameRef', () => {
  it.each([
    ['Lq7cw24C', 'Lq7cw24C'],
    ['https://lichess.org/Lq7cw24C', 'Lq7cw24C'],
    ['lichess.org/Lq7cw24C/black', 'Lq7cw24C'],
    ['https://lichess.org/Lq7cw24Cab12', 'Lq7cw24C'],
    ['https://lichess.org/Lq7cw24C#32', 'Lq7cw24C'],
    ['  https://en.lichess.org/Lq7cw24C?x=1 ', 'Lq7cw24C'],
  ])('%s', (input, id) => expect(parseGameRef(input)).toBe(id));

  it.each(['', 'short', 'https://example.com/Lq7cw24C', 'lichess.org/tv', 'Lq7cw24C!'])('rejects %j', (input) =>
    expect(parseGameRef(input)).toBeNull(),
  );
});

describe('parseStreamLine', () => {
  it('reads the game, positions and players', () => {
    const [game, start, e4] = events(STREAM);
    expect(game).toEqual({
      type: 'game',
      game: {
        id: 'Lq7cw24C',
        white: { name: 'alice', title: undefined, rating: 2571, bot: false },
        black: { name: 'bob', title: 'FM', rating: 2397, bot: false },
        speed: 'rapid',
        rated: true,
        variant: 'standard',
      },
    });
    expect(start).toEqual({ type: 'position', position: { fen: START, lm: undefined, wc: 600, bc: 600 } });
    expect(e4?.type === 'position' && e4.position.lm).toBe('e2e4');
  });

  it('reads the final line as the result', () => {
    // Recorded from a finished bullet game: it carries `fen` too.
    const final = {
      id: 'ZhC02t0H',
      variant: { key: 'standard', name: 'Standard', short: 'Std' },
      speed: 'bullet',
      rated: true,
      fen: '8/8/8/2p3K1/2kr1Rp1/8/8/8 b - - 19 64',
      turns: 127,
      status: { id: 35, name: 'outoftime' },
      winner: 'white',
      players: { white: { user: { name: 'a' }, rating: 3031 }, black: { user: { name: 'b' }, rating: 2930 } },
    };
    expect(parseStreamLine(final)).toEqual({ type: 'end', result: { status: 'outoftime', winner: 'white' } });
    expect(parseStreamLine({ ...GAME_LINE, status: { id: 31, name: 'resign' }, winner: 'black' })).toEqual({
      type: 'end',
      result: { status: 'resign', winner: 'black' },
    });
    expect(parseStreamLine({ ...GAME_LINE, status: 'draw' })).toEqual({ type: 'end', result: { status: 'draw' } });
    expect(parseStreamLine({ ...GAME_LINE, status: 'started' })?.type).toBe('game');
  });

  it('ignores what it does not use', () => {
    expect(parseStreamLine(null)).toBeNull();
    expect(parseStreamLine({ t: 'something' })).toBeNull();
  });

  it('describes results', () => {
    expect(resultText({ status: 'mate', winner: 'white' })).toBe('Checkmate. White wins.');
    expect(resultText({ status: 'resign', winner: 'black' })).toBe('White resigned. Black wins.');
    expect(resultText({ status: 'outoftime', winner: 'white' })).toBe('Black ran out of time. White wins.');
    expect(resultText({ status: 'draw' })).toBe('Draw.');
  });
});

describe('ndjson', () => {
  it('joins lines split across chunks, even mid-character, and skips keep-alives', async () => {
    const bytes = new TextEncoder().encode('{"a":1}\n\n{"name":"Ł"}\n{"c":3}');
    const cut = bytes.indexOf(0xc5) + 1; // inside the two bytes of "Ł"
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 4));
        c.enqueue(bytes.slice(4, cut));
        c.enqueue(bytes.slice(cut));
        c.close();
      },
    });
    const batches: unknown[][] = [];
    for await (const b of ndjson(body)) batches.push(b);
    expect(batches.flat()).toEqual([{ a: 1 }, { name: 'Ł' }, { c: 3 }]);
  });

  it('yields one batch per chunk', async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('{"a":1}\n{"b":2}\n{"c"'));
        c.enqueue(enc.encode(':3}\n'));
        c.close();
      },
    });
    const batches: unknown[][] = [];
    for await (const b of ndjson(body)) batches.push(b);
    expect(batches).toEqual([[{ a: 1 }, { b: 2 }], [{ c: 3 }]]);
  });
});

describe('liveReducer', () => {
  it('builds the move list and clocks from the stream', () => {
    const s = liveReducer(initialLive, { type: 'events', events: events(STREAM), at: 1000 });
    expect(s.phase).toBe('live');
    expect(s.startFen).toBe(START);
    expect(s.moves).toEqual(['e2e4', 'c7c5']);
    expect(s.clock).toEqual({ w: 597, b: 590, at: 1000 });
    expect(s.game?.black.title).toBe('FM');
  });

  it('starts over when a reconnect replays the game', () => {
    let s = liveReducer(initialLive, { type: 'events', events: events(STREAM), at: 0 });
    s = liveReducer(s, { type: 'events', events: events(STREAM.slice(0, 3)), at: 5 });
    expect(s.moves).toEqual(['e2e4']);
    expect(s.game?.id).toBe('Lq7cw24C');
  });

  it('drops the old game when a new one starts', () => {
    let s = liveReducer(initialLive, { type: 'events', events: events(STREAM), at: 0 });
    s = liveReducer(s, { type: 'events', events: events([{ ...GAME_LINE, id: 'zzzzzzzz' }]), at: 0 });
    expect(s.moves).toEqual([]);
    expect(s.clock).toBeNull();
    expect(s.game?.id).toBe('zzzzzzzz');
  });

  it('records the result', () => {
    let s = liveReducer(initialLive, { type: 'events', events: events(STREAM), at: 0 });
    s = liveReducer(s, { type: 'events', events: events([{ ...GAME_LINE, status: 'mate', winner: 'white' }]), at: 0 });
    expect(s.phase).toBe('ended');
    expect(s.result).toEqual({ status: 'mate', winner: 'white' });
    expect(s.moves).toHaveLength(2);
  });
});

describe('withPromotion', () => {
  // From a real stream: black promotes with g2g1 (g1=Q), then white with a7a8 (a8=Q+).
  const before = '6k1/P7/4p2p/8/7P/8/1pK3p1/8 b - - 0 61';
  const after = '6k1/P7/4p2p/8/7P/8/1pK5/6q1 w - - 0 62';
  it('adds the piece a pawn promoted to', () => {
    expect(withPromotion('g2g1', before, after)).toBe('g2g1q');
    expect(withPromotion('a7a8', after, 'Q5k1/8/4p2p/8/7P/8/1pK5/6q1 b - - 0 62')).toBe('a7a8q');
    expect(withPromotion('a7a8', after, 'N5k1/8/4p2p/8/7P/8/1pK5/6q1 b - - 0 62')).toBe('a7a8n');
  });
  it('leaves other moves alone', () => {
    expect(withPromotion('g2g1q', before, after)).toBe('g2g1q');
    expect(withPromotion('c2d1', before, '6k1/P7/4p2p/8/7P/8/1p4p1/3K4 b - - 1 61')).toBe('c2d1');
    // A rook, not a pawn, going to the last rank.
    expect(withPromotion('a7a8', '7k/R7/8/8/8/8/8/K7 w - - 0 1', 'R6k/8/8/8/8/8/8/K7 b - - 1 1')).toBe('a7a8');
    expect(withPromotion('e2e4', null, START)).toBe('e2e4');
  });
});

describe('helpers', () => {
  it('round-trips position keys', () => {
    expect(fromPositionKey(positionKey(START, []))).toEqual({ fen: START, moves: [] });
    expect(fromPositionKey(positionKey(START, ['e2e4', 'e7e5']))).toEqual({ fen: START, moves: ['e2e4', 'e7e5'] });
  });

  it('formats clocks', () => {
    expect(formatClock(187)).toBe('3:07');
    expect(formatClock(8.44)).toBe('8.4');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(-1)).toBe('0.0');
  });
});
