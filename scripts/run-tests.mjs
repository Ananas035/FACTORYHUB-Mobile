/**
 * Offline automated test runner: compiles tests + pure business modules with
 * the local TypeScript compiler, then runs them with Node's built-in test
 * runner and node:sqlite on temporary in-memory databases. No network access.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, '.test-build');
rmSync(outDir, { recursive: true, force: true });

const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tscBin)) {
  console.error('TypeScript is not installed. Run npm install first.');
  process.exit(1);
}

const compile = spawnSync(process.execPath, [tscBin, '-p', 'tsconfig.tests.json'], {
  cwd: root,
  stdio: 'inherit',
});
if (compile.status !== 0) {
  process.exit(compile.status ?? 1);
}

const testsDir = path.join(outDir, 'tests');
const testFiles = readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join(testsDir, name));

if (testFiles.length === 0) {
  console.error('No compiled test files were found.');
  process.exit(1);
}

const run = spawnSync(process.execPath, ['--test', ...testFiles], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(run.status ?? 1);
