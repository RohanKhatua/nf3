// Promise-based handle on the engine worker.
import type { SearchInfo } from './bridge';
import type { RequestBody, Response } from './protocol';

type Pending = {
  resolve: (r: Response) => void;
  reject: (e: Error) => void;
  onInfo?: (info: SearchInfo) => void;
};

export class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

export class EngineClient {
  /** Started on the first request, so a disposed client can be used again (React's StrictMode remounts). */
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private spawn(): Worker {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'nf3' });
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<Response>) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if (data.type === 'info') {
        p.onInfo?.(data.info);
        return;
      }
      this.pending.delete(data.id);
      if (data.type === 'error') p.reject(new Error(data.message));
      else p.resolve(data);
    };
    worker.onerror = (e) => this.failAll(new Error(e.message || 'engine worker failed'));
    return worker;
  }

  private failAll(e: Error) {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  request<T extends Response['type']>(
    body: RequestBody,
    onInfo?: (info: SearchInfo) => void,
  ): Promise<Extract<Response, { type: T }>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: Response) => void, reject, onInfo });
      (this.worker ?? this.spawn()).postMessage({ ...body, id });
    });
  }

  /** Stops whatever the engine is doing (a search can't be interrupted otherwise). */
  restart() {
    this.dispose();
  }

  /** Stops the worker; the next request starts a new one. */
  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.failAll(new Cancelled());
  }
}
