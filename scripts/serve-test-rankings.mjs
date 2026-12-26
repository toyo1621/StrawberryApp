import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const wrangler = join(root, 'node_modules/.bin/wrangler');
const scratch = await mkdtemp(join(tmpdir(), 'strawberry-ranking-e2e-'));
const config = join(scratch, 'wrangler.json');
const state = join(scratch, 'state');
const database = 'rankings-e2e';
const args = ['--config', config, '--local', '--persist-to', state];
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(scratch, 'wrangler.log') };

try {
  // Use separate bindings and no deployment secrets, even if a production .dev.vars exists.
  await writeFile(config, JSON.stringify({
    name: 'strawberry-rankings-e2e',
    main: join(root, 'worker/src/index.ts'),
    compatibility_date: '2026-07-05',
    vars: {
      ALLOWED_ORIGINS: 'http://127.0.0.1:4173',
      RATE_LIMIT_SALT: 'local-ranking-e2e',
    },
    d1_databases: [{
      binding: 'DB',
      database_name: database,
      database_id: '00000000-0000-4000-8000-000000000001',
      migrations_dir: join(root, 'worker/migrations'),
    }],
  }));
  execFileSync(wrangler, ['d1', 'migrations', 'apply', database, ...args], {
    cwd: scratch, env, stdio: ['ignore', 'inherit', 'inherit'], timeout: 90_000,
  });

  const worker = spawn(wrangler, [
    'dev', ...args, '--ip', '127.0.0.1', '--port', '43999', '--show-interactive-dev-session=false',
  ], { cwd: scratch, env, stdio: 'inherit' });
  let stopping = false;
  const stop = () => {
    stopping = true;
    worker.kill('SIGTERM');
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    const [exitCode] = await once(worker, 'exit');
    if (!stopping) {process.exitCode = exitCode || 1;}
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
