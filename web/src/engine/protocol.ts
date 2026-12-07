// Messages between the page and the engine worker.
import type { GameState, SearchInfo, SearchResult } from './bridge';

export type Request =
  | { id: number; type: 'state'; fen: string; moves: string[] }
  | { id: number; type: 'search'; fen: string; moves: string[]; ms: number; maxDepth?: number; lines?: number }
  | { id: number; type: 'perft'; fen: string; depth: number }
  | { id: number; type: 'san'; fen: string; sans: string[] }
  | { id: number; type: 'new-game' };

export interface PerftResult {
  nodes: number;
  ms: number;
}

export type Response =
  | { id: number; type: 'state'; state: GameState }
  | { id: number; type: 'info'; info: SearchInfo }
  | { id: number; type: 'search'; result: SearchResult; state: GameState }
  | { id: number; type: 'perft'; result: PerftResult }
  | { id: number; type: 'san'; moves: string[]; error?: string }
  | { id: number; type: 'done' }
  | { id: number; type: 'error'; message: string };

type Distribute<U> = U extends { id: number } ? Omit<U, 'id'> : never;
export type RequestBody = Distribute<Request>;
