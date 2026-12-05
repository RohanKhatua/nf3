import type { Color, SearchInfo } from '../engine/bridge';
import { formatCount, formatLine, formatScore, whiteScore, whiteShare } from '../lib/chess';

interface Props {
  info: SearchInfo | null;
  /** Side to move when `info` was produced, and moves played before it. */
  turn: Color;
  ply: number;
  thinking: boolean;
}

export function EnginePanel({ info, turn, ply, thinking }: Props) {
  const score = info ? whiteScore(info.score, turn) : { cp: 0 };
  const share = whiteShare(score);
  return (
    <section className="panel" aria-labelledby="engine-title">
      <header className="panel-head">
        <h2 id="engine-title">Engine</h2>
        <span className={`pulse${thinking ? ' on' : ''}`}>{thinking ? 'thinking' : 'idle'}</span>
      </header>
      <div className="evalbar" role="meter" aria-label="Evaluation, White's share" aria-valuenow={share} aria-valuemin={0} aria-valuemax={100}>
        <div className="evalbar-white" style={{ width: `${share}%` }} />
        <span className="evalbar-score">{info ? formatScore(score) : '0.00'}</span>
      </div>
      <dl className="stats">
        <div>
          <dt>Depth</dt>
          <dd>{info?.depth ?? '–'}</dd>
        </div>
        <div>
          <dt>Nodes</dt>
          <dd>{info ? formatCount(info.nodes) : '–'}</dd>
        </div>
        <div>
          <dt>kN/s</dt>
          <dd>{info ? formatCount(Math.round(info.nps / 1000)) : '–'}</dd>
        </div>
      </dl>
      <p className="pv" aria-label="Principal variation">
        {info && info.san.length > 0 ? formatLine(info.san, ply) : 'The line nf3 expects shows here while it thinks.'}
      </p>
    </section>
  );
}
