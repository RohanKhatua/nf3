// Compiles the Rust engine to WebAssembly and copies it into the app.
// Plain cargo: no wasm-pack or wasm-bindgen, the module exports a C ABI.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const engine = join(root, 'engine');
const target = 'wasm32-unknown-unknown';
const run = (cmd, args) => execFileSync(cmd, args, { cwd: engine, stdio: 'inherit' });

try {
  // Idempotent; skipped where Rust didn't come from rustup.
  run('rustup', ['target', 'add', target]);
} catch {
  console.warn(`rustup not available; assuming the ${target} target is installed`);
}
run('cargo', ['build', '--release', '--lib', '--target', target]);

const built = join(engine, 'target', target, 'release', 'nf3.wasm');
const out = join(root, 'web', 'src', 'engine', 'nf3.wasm');
if (!existsSync(built)) throw new Error(`${built} was not produced`);
copyFileSync(built, out);
console.log(`engine: ${(statSync(out).size / 1024).toFixed(0)} KB -> src/engine/nf3.wasm`);
