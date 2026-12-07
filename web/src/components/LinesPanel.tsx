import type { Color, SearchInfo } from '../engine/bridge';
import { LINES } from '../engine/useAnalysis';
import { formatCount, formatLine, formatScore, whiteScore, whiteShare } from '../lib/chess';

/** How the move that reached this position compares with nf3's choice before it. */
export interface Verdict {
  /** The move played, in SAN, with its move number. */
  played: string;
  /** nf3's best move in the position before, if it differs. */
  preferred?: string;
  /** Scores from White's side, when known. */
  playedScore?: string;
  preferredScore?: string;
}

interface Props {
  lines: readonly SearchInfo[];
  /** Side to move in the analysed position, and moves played before it. */
  turn: Color;
  ply: number;
  thinking: boolean;
  /** Why there are no lines, if the position can't be analysed. */
  note?: string;
  verdict?: Verdict | null;
}

const SHOWN_PLIES = 10;

export function LinesPanel({ lines, turn, ply, thinking, note, verdict }: Props) {
  const best = lines[0];
  const score = best ? whiteScore(best.score, turn) : { cp: 0 };
  const share = whiteShare(score);
  return (
    <section className="panel" aria-labelledby="lines-title">
      <header className="panel-head">
        <h2 id="lines-title">nf3's lines</h2>
        <span className={`pulse${thinking ? ' on' : ''}`}>
          {thinking ? 'thinking' : best ? `depth ${best.depth}` : 'idle'}
        </span>
      </header>
      <div
        className="evalbar"
        role="meter"
        aria-label="Evaluation, White's share"
        aria-valuenow={share}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="evalbar-white" style={{ width: `${share}%` }} />
        <span className="evalbar-score">{best ? formatScore(score) : '0.00'}</span>
      </div>
      {note ? (
        <p className="muted small">{note}</p>
      ) : (
        <ol className="lines" aria-label="Best lines, best first">
          {Array.from({ length: LINES }, (_, i) => {
            const line = lines[i];
            return (
              <li key={i} className={line ? '' : 'empty'}>
                <span className="line-score">{line ? formatScore(whiteScore(line.score, turn)) : '…'}</span>
                <span className="line-moves">
                  {line ? formatLine(line.san.slice(0, SHOWN_PLIES), ply) : i === 0 ? 'Searching…' : ''}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {verdict && (
        <p className="played small" aria-live="polite">
          {verdict.preferred ? (
            <>
              <strong>{verdict.played}</strong>
              {verdict.playedScore && ` (${verdict.playedScore})`}. nf3 preferred <strong>{verdict.preferred}</strong>
              {verdict.preferredScore && ` (${verdict.preferredScore})`}.
            </>
          ) : (
            <>
              <strong>{verdict.played}</strong> was nf3's first choice.
            </>
          )}
        </p>
      )}
      <dl className="stats">
        <div>
          <dt>Depth</dt>
          <dd>{best?.depth ?? '–'}</dd>
        </div>
        <div>
          <dt>Nodes</dt>
          <dd>{best ? formatCount(best.nodes) : '–'}</dd>
        </div>
        <div>
          <dt>kN/s</dt>
          <dd>{best ? formatCount(Math.round(best.nps / 1000)) : '–'}</dd>
        </div>
      </dl>
    </section>
  );
}
