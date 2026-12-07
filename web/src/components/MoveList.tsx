import { useEffect, useRef } from 'react';
import { movePairs } from '../lib/chess';

interface Props {
  sans: readonly string[];
  /** Index of the move to mark; the last one by default. */
  current?: number;
  /** Makes the moves buttons; called with the number of moves played up to and including the one picked. */
  onSelect?: (ply: number) => void;
}

export function MoveList({ sans, current = sans.length - 1, onSelect }: Props) {
  const end = useRef<HTMLOListElement>(null);
  useEffect(() => {
    end.current?.scrollTo({ top: end.current.scrollHeight });
  }, [sans.length]);

  const move = (san: string | undefined, i: number) => {
    if (san === undefined) return <span />;
    const cls = i === current ? 'current' : '';
    return onSelect ? (
      <button type="button" className={`mv ${cls}`} onClick={() => onSelect(i + 1)} aria-current={i === current}>
        {san}
      </button>
    ) : (
      <span className={cls}>{san}</span>
    );
  };

  return (
    <section className="panel" aria-labelledby="moves-title">
      <header className="panel-head">
        <h2 id="moves-title">Moves</h2>
        <span className="muted">{sans.length === 0 ? '' : `${Math.ceil(sans.length / 2)}`}</span>
      </header>
      {sans.length === 0 ? (
        <p className="muted small">No moves yet.</p>
      ) : (
        <ol className="moves" ref={end}>
          {movePairs(sans).map((p, i) => (
            <li key={p.n}>
              <span className="n">{p.n}.</span>
              {move(p.white, i * 2)}
              {move(p.black, i * 2 + 1)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
