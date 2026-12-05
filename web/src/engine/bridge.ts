// Typed wrapper around the engine's C ABI (engine/src/wasm.rs). Works in a
// Web Worker and in Node, so the tests drive the same code the site does.

export type Color = 'w' | 'b';
export type Status = 'playing' | 'checkmate' | 'stalemate' | 'repetition' | 'fifty-moves' | 'insufficient-material';
export interface MoveInfo {
  uci: string;
  san: string;
}
export interface GameState {
  fen: string;
  turn: Color;
  check: boolean;
  status: Status;
  /** Legal moves in this position. */
  moves: MoveInfo[];
  /** Moves played since the position was loaded. */
  history: MoveInfo[];
}
export type Score = { cp: number } | { mate: number };
export interface SearchInfo {
  depth: number;
  /** From the point of view of the side to move. */
  score: Score;
  nodes: number;
  nps: number;
  time: number;
  pv: string[];
  san: string[];
}
export interface SearchResult {
  best: string | null;
  san: string | null;
  score: number;
  depth: number;
}

interface Exports {
  memory: WebAssembly.Memory;
  input_ptr(): number;
  output_ptr(): number;
  output_len(): number;
  new_game(): void;
  load_fen(len: number): number;
  play(len: number): number;
  undo(): number;
  state(): number;
  search(ms: number, maxDepth: number): number;
  perft(depth: number): number;
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export class Engine {
  private onInfo: ((info: SearchInfo) => void) | null = null;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private ex!: Exports;

  static async load(source: BufferSource | WebAssembly.Module): Promise<Engine> {
    const engine = new Engine();
    const imports = {
      env: {
        now: () => performance.now(),
        info: (ptr: number, len: number) => engine.onInfo?.(JSON.parse(engine.read(ptr, len)) as SearchInfo),
      },
    };
    const instance =
      source instanceof WebAssembly.Module
        ? await WebAssembly.instantiate(source, imports)
        : (await WebAssembly.instantiate(source, imports)).instance;
    engine.ex = instance.exports as unknown as Exports;
    return engine;
  }

  private read(ptr: number, len: number): string {
    return this.decoder.decode(new Uint8Array(this.ex.memory.buffer, ptr, len));
  }

  private write(s: string): number {
    const bytes = this.encoder.encode(s);
    if (bytes.length > 4096) throw new Error('input too long');
    new Uint8Array(this.ex.memory.buffer, this.ex.input_ptr(), bytes.length).set(bytes);
    return bytes.length;
  }

  private output(len: number): string {
    return this.read(this.ex.output_ptr(), len);
  }

  newGame(): void {
    this.ex.new_game();
  }

  loadFen(fen: string): boolean {
    return this.ex.load_fen(this.write(fen)) === 1;
  }

  play(uci: string): boolean {
    return this.ex.play(this.write(uci)) === 1;
  }

  undo(): boolean {
    return this.ex.undo() === 1;
  }

  /** Loads `fen` and plays `moves`; throws on an illegal move. */
  setPosition(fen: string, moves: readonly string[]): void {
    if (!this.loadFen(fen)) throw new Error(`invalid FEN: ${fen}`);
    for (const m of moves) if (!this.play(m)) throw new Error(`illegal move: ${m}`);
  }

  state(): GameState {
    return JSON.parse(this.output(this.ex.state())) as GameState;
  }

  /** Thinks for `ms` milliseconds (0 = no limit) up to `maxDepth` (0 = no limit). */
  search(ms: number, maxDepth = 0, onInfo?: (info: SearchInfo) => void): SearchResult {
    this.onInfo = onInfo ?? null;
    try {
      return JSON.parse(this.output(this.ex.search(ms, maxDepth))) as SearchResult;
    } finally {
      this.onInfo = null;
    }
  }

  perft(depth: number): number {
    return this.ex.perft(depth);
  }
}
