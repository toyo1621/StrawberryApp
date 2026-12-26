import assert from 'node:assert/strict';
import test from 'node:test';
import { recordIncident } from './monitor-incident.mjs';

function fixture(webhook = 'https://example.invalid/private-key') {
  let open = null;
  const messages = [];
  const gh = (resource, action, id, ...args) => {
    if (resource === 'label') {return;}
    if (action === 'list') {return JSON.stringify(open ? [open] : []);}
    if (action === 'create') {
      assert.equal(open, null);
      open = { number: 42, labels: [] };
      return 'https://github.com/example/game/issues/42';
    }
    assert.equal(id, '42');
    if (action === 'edit') {open.labels.push({ name: args.at(-1) });}
    if (action === 'close') {open = null;}
  };
  const run = (result, status = 204, endpoint = webhook) => recordIncident({
    SMOKE_RESULT: result, ALERT_WEBHOOK_URL: endpoint,
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'example/game', GITHUB_RUN_ID: '123',
  }, gh, async (url, options) => {
    assert.equal(options.redirect, 'error');
    messages.push(JSON.parse(options.body).status);
    if (!status) {throw new Error(url);}
    return new Response(null, { status });
  });
  return { run, messages, isOpen: () => Boolean(open) };
}

test('failed deliveries retry on the next check without repeating accepted alerts', async () => {
  const { run, messages, isOpen } = fixture();
  await run('success');
  await assert.rejects(run('failure', 503), /delivery failed/);
  assert.ok(isOpen());
  await run('failure');
  await run('failure');
  await assert.rejects(run('success', 307), /delivery failed/);
  assert.ok(isOpen());
  await run('success');
  await run('success');
  assert.ok(!isOpen());
  assert.deepEqual(messages, ['failure', 'failure', 'recovered', 'recovered']);
});

test('delivery errors hide the URL and recovery is not sent for an unacknowledged outage', async () => {
  const { run, messages, isOpen } = fixture();
  await assert.rejects(run('failure', 0), { message: 'Monitor webhook delivery failed.' });
  await run('success');
  assert.deepEqual(messages, ['failure']);
  assert.ok(!isOpen());
});

test('a missing endpoint keeps an acknowledged incident open until recovery can be delivered', async () => {
  const { run, messages, isOpen } = fixture();
  await run('failure');
  await assert.rejects(run('success', 204, ''), /missing/i);
  assert.ok(isOpen());
  await run('success');
  assert.ok(!isOpen());
  assert.deepEqual(messages, ['failure', 'recovered']);
});

test('issue tracking still works without an external webhook', async () => {
  const { run, messages, isOpen } = fixture('');
  await run('failure');
  assert.ok(isOpen());
  await run('success');
  assert.ok(!isOpen());
  assert.deepEqual(messages, []);
});
