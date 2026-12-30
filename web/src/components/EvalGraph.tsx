// White's winning chance after each move, with the bad moves marked. The move
// list beside it carries the same information as text.
import { useState, type MouseEvent } from 'react';
import type { Judgement, PositionEval } from '../analyse/review';

interface Props {
  evals: readonly (PositionEval | null)[];
  judged: readonly (Judgement | null)[];
  /** Position shown on the board, 0 for the start. */
  ply: number;
  /** "14… Nxe4??" for the move that led to a position, or "Start". */
  label: (ply: number) => string;
  onSelect: (ply: number) => void;
}

export function EvalGraph({ evals, judged, ply, label, onSelect }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const last = Math.max(1, evals.length - 1);
  const x = (i: number) => (i / last) * 100;
  const y = (win: number) => (1 - win) * 100;
  const points = evals.flatMap((e, i) => (e ? [[x(i), y(e.win)] as const] : []));
  const line = points.map(([px, py]) => `${px},${py}`).join(' ');

  const at = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(evals.length - 1, Math.round(((e.clientX - r.left) / r.width) * last)));
  };
  const shown = hover === null ? null : evals[hover];

  return (
    <figure className="graph">
      <figcaption className="field-label">White's winning chance</figcaption>
      <div className="graph-frame">
        <div className="graph-axis" aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <div
          className="graph-plot"
          onPointerMove={(e) => setHover(at(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => onSelect(at(e))}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Graph of White's winning chance after each move">
            {points.length > 1 && (
              <polygon className="graph-area" points={`${points[0]![0]},100 ${line} ${points.at(-1)![0]},100`} />
            )}
            <line className="graph-mid" x1="0" x2="100" y1="50" y2="50" />
            <line className="graph-now" x1={x(ply)} x2={x(ply)} y1="0" y2="100" />
            {hover !== null && <line className="graph-hover" x1={x(hover)} x2={x(hover)} y1="0" y2="100" />}
            <polyline className="graph-line" points={line} />
          </svg>
          {judged.map((j, i) => {
            const e = evals[i + 1];
            return j && e && j.grade !== 'inaccuracy' ? (
              <span key={i} className={`graph-dot ${j.color}`} style={{ left: `${x(i + 1)}%`, top: `${y(e.win)}%` }} />
            ) : null;
          })}
          {hover !== null && (
            <div className={`graph-tip${x(hover) > 50 ? ' left' : ''}`} style={{ left: `${x(hover)}%` }}>
              <strong>{shown?.text ?? '…'}</strong> {label(hover)}
            </div>
          )}
        </div>
      </div>
    </figure>
  );
}
