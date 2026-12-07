import { useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Color } from '../engine/bridge';
import { parseFen, SQUARES, type PieceCode } from '../lib/chess';
import { PIECES, pieceName } from '../pieces';

/** An engine suggestion drawn on the board; `rank` 0 is the best line. */
export interface Arrow {
  from: string;
  to: string;
  rank: number;
}

interface Props {
  fen: string;
  orientation: Color;
  /** Legal moves in UCI; empty when it isn't the player's turn. */
  legal: readonly string[];
  lastMove?: string;
  check: boolean;
  onMove: (uci: string) => void;
  arrows?: readonly Arrow[];
}

interface Drag {
  from: string;
  /** Board position and size when the drag started. */
  rect: { left: number; top: number; size: number };
  x: number;
  y: number;
  moved: boolean;
}

const PROMOTIONS = ['q', 'n', 'r', 'b'] as const;

/** Board coordinates (0..8, top-left origin) of a square's centre. */
function centre(sq: string, orientation: Color): [number, number] {
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]) - 1;
  return orientation === 'w' ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

/** An arrow as one polygon: a shaft `w` wide and a head, tip at the target square's centre. */
function arrowPoints(a: [number, number], b: [number, number], w: number): string {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(dx, dy);
  const [ux, uy] = [dx / len, dy / len];
  const [nx, ny] = [-uy, ux];
  const head = Math.min(0.42, len * 0.45);
  const start = 0.18;
  const base = len - head;
  const at = (along: number, across: number) =>
    `${(a[0] + ux * along + nx * across).toFixed(3)},${(a[1] + uy * along + ny * across).toFixed(3)}`;
  return [
    at(start, w / 2),
    at(base, w / 2),
    at(base, w * 1.6),
    at(len, 0),
    at(base, -w * 1.6),
    at(base, -w / 2),
    at(start, -w / 2),
  ].join(' ');
}

const ARROW_WIDTH = [0.16, 0.11, 0.09];

export function Board({ fen, orientation, legal, lastMove, check, onMove, arrows = [] }: Props) {
  const board = useMemo(() => parseFen(fen), [fen]);
  const turn = fen.split(' ')[1] as Color;
  const ref = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);

  // A new position clears any half-made move.
  const [seenFen, setSeenFen] = useState(fen);
  if (seenFen !== fen) {
    setSeenFen(fen);
    setSelected(null);
    setDrag(null);
    setPromotion(null);
  }

  const targets = useMemo(() => {
    const t = new Map<string, string[]>();
    for (const m of legal) {
      const from = m.slice(0, 2);
      t.set(from, [...(t.get(from) ?? []), m]);
    }
    return t;
  }, [legal]);

  const dests = new Set((selected ? (targets.get(selected) ?? []) : []).map((m) => m.slice(2, 4)));
  const kingSquare = check ? [...board].find(([, p]) => p === `${turn}K`)?.[0] : undefined;
  const order = orientation === 'w' ? [...Array(64).keys()].map((i) => (7 - (i >> 3)) * 8 + (i & 7)) : [...Array(64).keys()].map((i) => (i >> 3) * 8 + (7 - (i & 7)));

  function squareAt(clientX: number, clientY: number): string | null {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return null;
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return SQUARES[order[row * 8 + col]!]!;
  }

  function tryMove(from: string, to: string): boolean {
    const moves = (targets.get(from) ?? []).filter((m) => m.slice(2, 4) === to);
    if (moves.length === 0) return false;
    if (moves.length > 1) setPromotion({ from, to });
    else onMove(moves[0]!);
    setSelected(null);
    return true;
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (promotion || e.button !== 0) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (selected && dests.has(sq) && tryMove(selected, sq)) return;
    if (targets.has(sq)) {
      setSelected(sq);
      const r = e.currentTarget.getBoundingClientRect();
      setDrag({ from: sq, rect: { left: r.left, top: r.top, size: r.width }, x: e.clientX, y: e.clientY, moved: false });
      ref.current?.setPointerCapture(e.pointerId);
      e.preventDefault();
    } else {
      setSelected(null);
    }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4;
    setDrag({ ...drag, x: e.clientX, y: e.clientY, moved });
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (drag.moved && sq && sq !== drag.from) tryMove(drag.from, sq);
    setDrag(null);
  }

  const dragPiece = drag?.moved ? board.get(drag.from) : undefined;
  const last = lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : [];

  return (
    <div className="board-wrap">
      <div
        ref={ref}
        className={`board${drag?.moved ? ' dragging' : ''}${legal.length === 0 ? ' still' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        role="grid"
        aria-label="Chessboard"
      >
        {order.map((idx, i) => {
          const sq = SQUARES[idx]!;
          const piece = board.get(sq);
          const dark = ((idx & 7) + (idx >> 3)) % 2 === 0;
          const classes = ['sq', dark ? 'dark' : 'light'];
          if (last.includes(sq)) classes.push('last');
          if (sq === selected) classes.push('selected');
          if (sq === kingSquare) classes.push('check');
          if (dests.has(sq)) classes.push(piece ? 'capture' : 'dest');
          const row = i >> 3;
          const col = i & 7;
          return (
            <div key={sq} className={classes.join(' ')} data-square={sq} aria-label={piece ? `${sq}, ${pieceName(piece)}` : sq}>
              {col === 0 && <span className="coord rank">{sq[1]}</span>}
              {row === 7 && <span className="coord file">{sq[0]}</span>}
              {piece && (
                <img
                  src={PIECES[piece]}
                  alt=""
                  draggable={false}
                  className={drag?.moved && drag.from === sq ? 'piece ghost' : 'piece'}
                />
              )}
            </div>
          );
        })}
        {arrows.length > 0 && (
          <svg className="arrows" viewBox="0 0 8 8" aria-hidden="true">
            {[...arrows].reverse().map((a) => (
              <polygon
                key={`${a.rank}${a.from}${a.to}`}
                className={`arrow rank-${a.rank}`}
                points={arrowPoints(centre(a.from, orientation), centre(a.to, orientation), ARROW_WIDTH[a.rank] ?? 0.09)}
              />
            ))}
          </svg>
        )}
        {dragPiece && drag && (
          <img
            src={PIECES[dragPiece]}
            alt=""
            className="piece floating"
            style={{
              width: drag.rect.size / 8,
              height: drag.rect.size / 8,
              left: drag.x - drag.rect.left - drag.rect.size / 16,
              top: drag.y - drag.rect.top - drag.rect.size / 16,
            }}
          />
        )}
      </div>
      {promotion && (
        <div className="promotion" role="dialog" aria-label="Promote to">
          <div className="promotion-card">
            <p>Promote to</p>
            <div className="promotion-pieces">
              {PROMOTIONS.map((p) => {
                const code = `${turn}${p.toUpperCase()}` as PieceCode;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      onMove(promotion.from + promotion.to + p);
                      setPromotion(null);
                    }}
                    aria-label={pieceName(code)}
                  >
                    <img src={PIECES[code]} alt="" />
                  </button>
                );
              })}
            </div>
            <button type="button" className="link" onClick={() => setPromotion(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
