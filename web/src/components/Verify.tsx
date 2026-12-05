import { useEffect, useRef, useState } from 'react';
import { EngineClient } from '../engine/client';
import { formatCount, formatRate } from '../lib/chess';
import { PERFT_CASES } from '../lib/perft';

type Row = { nodes: number; ms: number } | 'running' | null;

export function Verify() {
  const client = useRef<EngineClient | null>(null);
  const [rows, setRows] = useState<Row[]>(PERFT_CASES.map(() => null));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => client.current?.dispose(), []);

  async function run() {
    client.current ??= new EngineClient();
    setRunning(true);
    setError(null);
    setRows(PERFT_CASES.map(() => null));
    try {
      for (const [i, c] of PERFT_CASES.entries()) {
        setRows((r) => r.map((x, j) => (j === i ? 'running' : x)));
        const res = await client.current.request<'perft'>({ type: 'perft', fen: c.fen, depth: c.depth });
        setRows((r) => r.map((x, j) => (j === i ? res.result : x)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const done = rows.filter((r): r is { nodes: number; ms: number } => typeof r === 'object' && r !== null);
  const allDone = done.length === PERFT_CASES.length;
  const allMatch = allDone && done.every((r, i) => r.nodes === PERFT_CASES[i]!.expected);
  const totalNodes = done.reduce((s, r) => s + r.nodes, 0);
  const totalMs = done.reduce((s, r) => s + r.ms, 0);

  return (
    <section className="panel" aria-labelledby="verify-title">
      <header className="panel-head">
        <h2 id="verify-title">Move generator</h2>
      </header>
      <p className="small muted">
        Perft counts every legal move sequence to a fixed depth. One wrong castling or en passant rule and the totals
        stop matching the published ones. This runs in your browser, on the same WebAssembly the engine plays with.
      </p>
      <button type="button" className="btn primary wide" onClick={run} disabled={running}>
        {running ? 'Counting…' : 'Verify move generator'}
      </button>
      <table className="perft">
        <thead>
          <tr>
            <th scope="col">Position</th>
            <th scope="col">Depth</th>
            <th scope="col" className="num">Expected</th>
            <th scope="col" className="num">nf3</th>
          </tr>
        </thead>
        <tbody>
          {PERFT_CASES.map((c, i) => {
            const r = rows[i];
            const ok = typeof r === 'object' && r !== null && r.nodes === c.expected;
            return (
              <tr key={c.name}>
                <th scope="row">{c.name}</th>
                <td>{c.depth}</td>
                <td className="num">{formatCount(c.expected)}</td>
                <td className={`num${typeof r === 'object' && r !== null ? (ok ? ' ok' : ' bad') : ''}`}>
                  {r === 'running' ? '…' : r ? `${formatCount(r.nodes)} ${ok ? '✓' : '✗'}` : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {error && <p className="small bad">{error}</p>}
      {allDone && (
        <p className="verdict" role="status">
          <strong>{allMatch ? 'All five match.' : 'Mismatch.'}</strong> {formatCount(totalNodes)} positions in{' '}
          {(totalMs / 1000).toFixed(2)} s, {formatRate(totalNodes, totalMs)} nodes/s.
        </p>
      )}
    </section>
  );
}
