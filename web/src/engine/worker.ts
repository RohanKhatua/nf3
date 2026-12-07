// Runs the engine off the main thread. Each request carries the whole game
// (start FEN plus moves), so the page can throw the worker away mid-search
// and start a fresh one without losing anything.
import { Engine } from './bridge';
import type { Request, Response } from './protocol';
import wasmUrl from './nf3.wasm?url';

const ctx = self as unknown as {
  postMessage(message: Response): void;
  onmessage: ((event: MessageEvent<Request>) => void) | null;
};

const ready = fetch(wasmUrl)
  .then((r) => r.arrayBuffer())
  .then((bytes) => Engine.load(bytes));

ctx.onmessage = async ({ data: req }) => {
  try {
    const engine = await ready;
    switch (req.type) {
      case 'state':
        engine.setPosition(req.fen, req.moves);
        ctx.postMessage({ id: req.id, type: 'state', state: engine.state() });
        break;
      case 'search': {
        engine.setPosition(req.fen, req.moves);
        const result = engine.search(
          req.ms,
          req.maxDepth ?? 0,
          (info) => ctx.postMessage({ id: req.id, type: 'info', info }),
          req.lines ?? 1,
        );
        ctx.postMessage({ id: req.id, type: 'search', result, state: engine.state() });
        break;
      }
      case 'perft': {
        if (!engine.loadFen(req.fen)) throw new Error(`invalid FEN: ${req.fen}`);
        const start = performance.now();
        const nodes = engine.perft(req.depth);
        ctx.postMessage({ id: req.id, type: 'perft', result: { nodes, ms: performance.now() - start } });
        break;
      }
      case 'san':
        ctx.postMessage({ id: req.id, type: 'san', ...engine.sanToUci(req.fen, req.sans) });
        break;
      case 'new-game':
        engine.newGame();
        ctx.postMessage({ id: req.id, type: 'done' });
        break;
    }
  } catch (e) {
    ctx.postMessage({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
