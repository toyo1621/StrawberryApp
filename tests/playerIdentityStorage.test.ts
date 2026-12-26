import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMigratingPlayerIdentityStorage,
  type PlayerIdentityStorage,
} from '../src/services/playerIdentityStorageCore';

const createStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  const storage: PlayerIdentityStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
  return { storage, values };
};

test('migrates a legacy player identity into secure storage on first read', async () => {
  const secure = createStorage();
  const legacy = createStorage({ identity: 'existing-token' });
  const storage = createMigratingPlayerIdentityStorage(secure.storage, legacy.storage);

  assert.equal(await storage.getItem('identity'), 'existing-token');
  assert.equal(secure.values.get('identity'), 'existing-token');
  assert.equal(legacy.values.has('identity'), false);
});

test('prefers an existing secure identity and removes legacy copies on writes', async () => {
  const secure = createStorage({ identity: 'secure-token' });
  const legacy = createStorage({ identity: 'legacy-token' });
  const storage = createMigratingPlayerIdentityStorage(secure.storage, legacy.storage);

  assert.equal(await storage.getItem('identity'), 'secure-token');
  await storage.setItem('identity', 'new-token');
  assert.equal(secure.values.get('identity'), 'new-token');
  assert.equal(legacy.values.has('identity'), false);
});

test('an empty secure identity does not overwrite or discard either copy', async () => {
  const secure = createStorage({ identity: '' });
  const legacy = createStorage({ identity: 'legacy-token' });
  const storage = createMigratingPlayerIdentityStorage(secure.storage, legacy.storage);
  assert.equal(await storage.getItem('identity'), '');
  assert.equal(secure.values.get('identity'), '');
  assert.equal(legacy.values.get('identity'), 'legacy-token');
});

test('clears both secure and legacy identity stores', async () => {
  const secure = createStorage({ identity: 'secure-token' });
  const legacy = createStorage({ identity: 'legacy-token' });
  const storage = createMigratingPlayerIdentityStorage(secure.storage, legacy.storage);

  await storage.removeItem('identity');
  assert.equal(secure.values.has('identity'), false);
  assert.equal(legacy.values.has('identity'), false);
});

for (const failingStore of ['secure', 'legacy'] as const) {
test(`identity removal waits for the other store when ${failingStore} storage fails`, async () => {
  const secure = createStorage({ identity: 'secure-token' });
  const legacy = createStorage({ identity: 'legacy-token' });
  const failing = failingStore === 'secure' ? secure : legacy;
  const held = failingStore === 'secure' ? legacy : secure;
  let release!: () => void;
  let markStarted!: () => void;
  const waiting = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  failing.storage.removeItem = async () => {throw new Error('storage unavailable');};
  held.storage.removeItem = async (key) => {markStarted(); await waiting; held.values.delete(key);};
  const storage = createMigratingPlayerIdentityStorage(secure.storage, legacy.storage);
  let finished = false;
  const result = storage.removeItem('identity').then(() => null, (error: unknown) => error)
    .finally(() => {finished = true;});
  try {
    await started;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(finished, false);
    release();
    assert.match(String(await result), /storage unavailable/);
    assert.equal(held.values.has('identity'), false);
  } finally {release(); await result;}
});
}
