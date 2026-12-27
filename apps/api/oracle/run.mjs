/* global process, console, fetch, setTimeout, URL */
/**
 * Starts the API with chosen bugs, then runs the oracle suite against it.
 *   node oracle/run.mjs           matrix: clean must pass, each bug must be caught
 *   node oracle/run.mjs --blind   one secret choice (a bug, or none), revealed after
 * Needs DATABASE_URL (migrated), REDIS_URL and a built @lir/shared.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const source = readFileSync(new URL('../src/bugs.ts', import.meta.url), 'utf8');
const bugs = [...source.match(/BUG_IDS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const port = process.env.ORACLE_PORT ?? '3999';
const base = `http://127.0.0.1:${port}`;

async function run(bug, show) {
  const api = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd,
    env: { ...process.env, API_PORT: port, INJECT_BUGS: bug, LOG_LEVEL: 'error' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    for (let tries = 0; ; tries += 1) {
      if (api.exitCode !== null) throw new Error('API exited during start');
      const ready = await fetch(`${base}/api/readyz`).then((r) => r.ok, () => false);
      if (ready) break;
      if (tries > 100) throw new Error('API not ready');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const env = { ...process.env, ORACLE_BASE_URL: base };
    delete env.INJECT_BUGS;
    const result = spawnSync('pnpm', ['exec', 'vitest', 'run', 'oracle', '--reporter=verbose'], {
      cwd,
      env,
      stdio: show ? 'inherit' : 'ignore',
    });
    return result.status === 0;
  } finally {
    const exited = new Promise((resolve) => api.once('exit', resolve));
    if (api.exitCode === null && api.kill()) await exited;
  }
}

if (process.argv.includes('--blind')) {
  const choice = ['', ...bugs][randomInt(bugs.length + 1)];
  const passed = await run(choice, true);
  console.log(`\nSuite verdict: ${passed ? 'CLEAN' : 'DEFECT FOUND'}`);
  console.log(`Active bug was: ${choice || 'none'}`);
  process.exitCode = passed === (choice === '') ? 0 : 1;
} else {
  let ok = true;
  for (const bug of ['', ...bugs]) {
    const passed = await run(bug, false);
    const expected = passed === (bug === '');
    ok &&= expected;
    const verdict = bug === '' ? (passed ? 'passes' : 'FAILS') : passed ? 'MISSED' : 'caught';
    console.log(`${expected ? 'ok  ' : 'BAD '} ${(bug || 'no bugs').padEnd(22)} ${verdict}`);
  }
  process.exitCode = ok ? 0 : 1;
}
