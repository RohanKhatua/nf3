import { useEffect, useRef } from 'react';
import { movePairs } from '../lib/chess';

export function MoveList({ sans }: { sans: readonly string[] }) {
  const end = useRef<HTMLOListElement>(null);
  useEffect(() => {
    end.current?.scrollTo({ top: end.current.scrollHeight });
  }, [sans.length]);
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
              <span className={i * 2 === sans.length - 1 ? 'current' : ''}>{p.white}</span>
              <span className={i * 2 + 1 === sans.length - 1 ? 'current' : ''}>{p.black ?? ''}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
