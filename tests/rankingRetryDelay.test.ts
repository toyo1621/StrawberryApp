import assert from 'node:assert/strict';
import test from 'node:test';

const values = new Map<string, string>();
const storage = {
  get length() {return values.size;},
  clear: () => values.clear(), getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => values.delete(key),
  setItem: (key: string, value: string) => {values.set(key, String(value));},
};
Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } });
const servicePromise = import('../src/services/rankingRetryDelay');
const apiPromise = import('../src/services/rankingsApiClient');
const key = 'strawberry_pending_retry_after_v1';

test('retry deadlines keep the latest delay, expire, and can be explicitly cleared', async () => {
  const service = await servicePromise;
  const { RankingsApiError } = await apiPromise;
  const originalNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    await service.clearPendingSyncDelay();
    await Promise.all([
      service.deferPendingSyncFor(new RankingsApiError('limited', 429, 60_000)),
      service.deferPendingSyncFor(new RankingsApiError('limited', 429, 30_000)),
    ]);
    assert.equal(values.get(key), '1060000');
    now += 59_999;
    assert.equal(await service.isPendingSyncDeferred(), true);
    now += 1;
    assert.equal(await service.isPendingSyncDeferred(), false);
    assert.equal(values.has(key), false);
    await service.deferPendingSyncFor(new RankingsApiError('limited', 429, 30_000));
    await service.clearPendingSyncDelay();
    assert.equal(values.has(key), false);
    assert.equal(await service.isPendingSyncDeferred(), false);
  } finally {Date.now = originalNow; await service.clearPendingSyncDelay();}
});

test('a storage write failure still defers retry in this app instance', async () => {
  const service = await servicePromise;
  const { RankingsApiError } = await apiPromise;
  const originalSet = storage.setItem;
  const warn = console.warn;
  storage.setItem = () => {throw new Error('storage unavailable');};
  console.warn = () => undefined;
  try {
    await service.deferPendingSyncFor(new RankingsApiError('limited', 429, 60_000));
    assert.equal(await service.isPendingSyncDeferred(), true);
    assert.equal(values.has(key), false);
  } finally {
    storage.setItem = originalSet;
    console.warn = warn;
    await service.clearPendingSyncDelay();
  }
});

test('a previously read deadline remains effective if storage becomes unavailable', async () => {
  const service = await servicePromise;
  const originalGet = storage.getItem;
  try {
    await service.clearPendingSyncDelay();
    values.set(key, String(Date.now() + 60_000));
    assert.equal(await service.isPendingSyncDeferred(), true);
    storage.getItem = () => {throw new Error('storage unavailable');};
    assert.equal(await service.isPendingSyncDeferred(), true);
  } finally {storage.getItem = originalGet; await service.clearPendingSyncDelay();}
});
