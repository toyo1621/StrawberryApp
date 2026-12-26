import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { heartbeatQuery, recordSuccess } from './record-monitor-success.mjs';

const repository = 'example/game';
const run = {
  id: 7, head_repository: { full_name: repository }, head_branch: 'main', event: 'schedule',
  status: 'completed', conclusion: 'success', path: '.github/workflows/monitor-production.yml',
  created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-02T00:00:00Z',
};

test('only the expected completed scheduled check can advance the heartbeat', () => {
  for (const change of [
    { head_repository: { full_name: 'other/game' } }, { head_branch: 'dev' }, { event: 'workflow_dispatch' },
    { status: 'in_progress' }, { conclusion: 'failure' }, { path: '.github/workflows/other.yml' },
    { created_at: 'bad-date' }, { created_at: '2999-01-01T00:00:00Z' }, { id: null },
  ]) {
    assert.throws(() => heartbeatQuery({ ...run, ...change }, repository));
  }
});

test('duplicate, delayed and retried runs never replace a newer success or the production row', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../worker/migrations/0012_production_monitor_heartbeat.sql', import.meta.url), 'utf8'));
    const write = (value) => {
      const { sql, params } = heartbeatQuery(value, repository);
      return db.prepare(sql).run(...params).changes;
    };
    const production = db.prepare("SELECT * FROM service_heartbeats WHERE monitor_name='production'");
    const before = production.get();
    assert.equal(write(run), 1);
    assert.equal(write(run), 0);
    assert.equal(write({ ...run, id: 8, created_at: '2025-01-01T00:30:00Z' }), 1);
    assert.equal(write({ ...run, updated_at: new Date().toISOString() }), 0);
    assert.equal(db.prepare("SELECT checked_at FROM service_heartbeats WHERE monitor_name='github-schedule-source'")
      .get().checked_at, '2025-01-01T00:30:00.000Z');
    assert.deepEqual(production.get(), before);
  } finally {db.close();}
});

test('D1 writes reject redirects, HTTP failures and failed queries inside HTTP 200', async () => {
  const env = {
    GITHUB_REPOSITORY: repository, CLOUDFLARE_ACCOUNT_ID: 'account', D1_DATABASE_ID: 'database', CLOUDFLARE_API_TOKEN: 'test',
  };
  const send = response => async (url, init) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/account/d1/database/database/query');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), heartbeatQuery(run, repository));
    return response;
  };
  for (const response of [
    Response.redirect('https://example.invalid/', 307), new Response(null, { status: 403 }),
    Response.json({ success: true, result: [{ success: false }] }),
  ]) {
    await assert.rejects(recordSuccess(run, env, send(response)), /D1 heartbeat write failed/);
  }
  await recordSuccess(run, env, send(Response.json({ success: true, result: [{ success: true, meta: { changes: 0 } }] })));
});
