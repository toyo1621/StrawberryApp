import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const directory = resolve(root, 'worker/migrations');
const auditedAdditiveMigrations = new Map([
  // This exact migration creates moderation tables and indexes without writing rankings.
  ['0014_ranking_moderation.sql', '5cab83fdc05fdbbb822848eb5dbabf96f58f84f10c57893461260243c43c60f8'],
]);

export const readD1MigrationPlan = () => readdirSync(directory).filter((file) => file.endsWith('.sql')).sort().map((name) => ({
  name,
  additive: auditedAdditiveMigrations.get(name) === createHash('sha256').update(readFileSync(resolve(directory, name))).digest('hex'),
}));

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

const verifySnapshot = (snapshot) => {
  if (!snapshot || !Array.isArray(snapshot.applied)
    || (snapshot.count !== null && !isCount(snapshot.count))
    || (snapshot.count === null) !== (snapshot.applied.length === 0)) {
    throw new Error('Unexpected D1 state: rankings must exist exactly when migrations have been applied.');
  }
};

export const verifyD1Before = (before, plan) => {
  verifySnapshot(before);
  if (before.applied.some((name, index) => plan[index]?.name !== name)) {
    throw new Error('D1 migration history does not match the repository migration order.');
  }
};

export const verifyD1After = (before, after, plan) => {
  verifyD1Before(before, plan);
  verifySnapshot(after);
  if (after.applied.length !== plan.length || after.applied.some((name, index) => plan[index].name !== name)) {
    throw new Error('D1 did not apply the complete expected migration list.');
  }
  const pending = plan.slice(before.applied.length);
  if (pending.some(({ additive }) => !additive) && (before.count ?? 0) !== after.count) {
    throw new Error(`Ranking row count changed across a migration that was not audited as additive: ${before.count ?? 0} -> ${after.count}.`);
  }
  return pending.map(({ name }) => name);
};

const queryD1 = (scopeArgs, sql) => {
  const response = JSON.parse(execFileSync(resolve(root, 'node_modules/.bin/wrangler'), [
    'd1', 'execute', 'strawberry-rankings', '--config', resolve(root, 'worker/wrangler.toml'),
    ...scopeArgs, '--json', '--command', sql,
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }));
  if (response[0]?.success !== true || !Array.isArray(response[0].results)) {
    throw new Error('D1 did not return a successful query result.');
  }
  return response[0].results;
};

export const readD1Snapshot = (scopeArgs) => {
  const tables = queryD1(scopeArgs, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('d1_migrations', 'rankings')");
  const present = new Set(tables.map(({ name }) => name));
  return {
    applied: present.has('d1_migrations')
      ? queryD1(scopeArgs, 'SELECT name FROM d1_migrations ORDER BY id').map(({ name }) => name)
      : [],
    count: present.has('rankings') ? queryD1(scopeArgs, 'SELECT COUNT(*) AS total FROM rankings')[0]?.total : null,
  };
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [stage, scope] = process.argv.slice(2);
  if (!['capture', 'verify'].includes(stage) || scope !== '--remote' || process.argv.length !== 4) {
    throw new Error('Usage: d1-release-guard.mjs <capture|verify> --remote');
  }
  const plan = readD1MigrationPlan();
  const snapshot = readD1Snapshot([scope]);
  if (stage === 'capture') {
    verifyD1Before(snapshot, plan);
    console.log(JSON.stringify(snapshot));
  } else {
    const before = JSON.parse(process.env.D1_BEFORE ?? 'null');
    const applied = verifyD1After(before, snapshot, plan);
    const details = `- Ranking rows: ${before.count ?? 0} -> ${snapshot.count} (ordinary writes may occur)\n- Applied: ${applied.join(', ') || 'none'}\n`;
    if (process.env.GITHUB_STEP_SUMMARY) {appendFileSync(process.env.GITHUB_STEP_SUMMARY, details);}
    console.log(details.trim());
  }
}
