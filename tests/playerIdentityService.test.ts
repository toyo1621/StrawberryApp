import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const values = new Map<string, string>();
const localStorage = {
  get length() { return values.size; },
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => values.delete(key),
  setItem: (key: string, value: string) => values.set(key, String(value)),
};

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { localStorage },
});

const servicePromise = import('../src/services/playerIdentityService');

beforeEach(() => values.clear());

test('creates and reuses a version 4 player identity', async () => {
  const service = await servicePromise;
  const created = await service.getPlayerToken();

  assert.match(created, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(await service.getStoredPlayerToken(), created);
  assert.equal(await service.getPlayerToken(), created);
});

test('concurrent identity requests agree with the token persisted for later deletion', async () => {
  const service = await servicePromise;
  const requested = await Promise.all(Array.from({ length: 4 }, () => service.getPlayerToken()));
  assert.equal(new Set(requested).size, 1);
  assert.equal(await service.getStoredPlayerToken(), requested[0]);
});

for (const invalid of ['not-a-token', '']) {
test('preserves a malformed stored identity instead of replacing it', async () => {
  const service = await servicePromise;
  values.set('player_private_token_v1', invalid);

  await assert.rejects(service.getStoredPlayerToken(), service.InvalidPlayerIdentityError);
  await assert.rejects(service.getPlayerToken(), service.InvalidPlayerIdentityError);
  assert.equal(values.get('player_private_token_v1'), invalid);
});
}

for (const key of ['strawberry_player_blocks_v1', 'strawberry_pending_scores_v1']) {
  for (const stored of ['[{"old":true}]', 'broken-json']) {
    test(`preserves ${key} and does not create an unrelated identity`, async () => {
      const service = await servicePromise;
      values.set(key, stored);
      await assert.rejects(service.getPlayerToken(), service.InvalidPlayerIdentityError);
      assert.equal(values.has('player_private_token_v1'), false);
      assert.equal(values.get(key), stored);
    });
  }
  test(`an empty ${key} does not prevent creating an identity`, async () => {
    const service = await servicePromise;
    values.set(key, '[]');
    assert.match(await service.getPlayerToken(), /^[0-9a-f-]{36}$/i);
  });
}
