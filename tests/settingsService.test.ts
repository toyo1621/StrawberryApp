import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const values = new Map<string, string>();
const localStorage = {
  get length() { return values.size; },
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => values.delete(key),
  setItem: (key: string, value: string) => { values.set(key, String(value)); },
};

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { localStorage },
});

const settingsServicePromise = import('../src/services/settingsService');

beforeEach(() => values.clear());

test('legacy settings gain online ranking participation without losing preferences', async () => {
  const settingsService = await settingsServicePromise;
  values.set('app_settings', JSON.stringify({ darkMode: true, hapticsEnabled: false }));

  assert.deepEqual(await settingsService.loadSettings(), {
    darkMode: true,
    hapticsEnabled: false,
    onlineRankingsEnabled: true,
  });
});

test('concurrent settings updates preserve changes to different controls', async () => {
  const settingsService = await settingsServicePromise;

  await Promise.all([
    settingsService.updateSettings({ darkMode: true }),
    settingsService.updateSettings({ onlineRankingsEnabled: false }),
  ]);

  assert.deepEqual(await settingsService.loadSettings(), {
    darkMode: true,
    hapticsEnabled: true,
    onlineRankingsEnabled: false,
  });
});

test('reenabling rankings waits for the opt-out cleanup to finish', { timeout: 5_000 }, async () => {
  const { updateSettings } = await settingsServicePromise;
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const disable = updateSettings({ onlineRankingsEnabled: false }, { afterWrite: async () => {markStarted(); await held;} });
  try {
    await started;
    let enabled = false;
    const enable = updateSettings({ onlineRankingsEnabled: true }).then(() => {enabled = true;});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(enabled, false);
    assert.equal(JSON.parse(values.get('app_settings') ?? '{}').onlineRankingsEnabled, false);
    release();
    await disable;
    await enable;
    assert.equal(enabled, true);
  } finally {release(); await disable;}
});

test('a failed pre-update cleanup leaves the persisted settings unchanged', async () => {
  const { loadSettings, updateSettings } = await settingsServicePromise;
  await updateSettings({ onlineRankingsEnabled: false });
  await assert.rejects(updateSettings({ onlineRankingsEnabled: true }, { beforeWrite: async () => {
    throw new Error('cleanup failed');
  } }), /cleanup failed/);
  assert.equal((await loadSettings()).onlineRankingsEnabled, false);
  await updateSettings({ onlineRankingsEnabled: true }, { beforeWrite: async (current, next) => {
    assert.equal(current.onlineRankingsEnabled, false);
    assert.equal(next.onlineRankingsEnabled, true);
  } });
  assert.equal((await loadSettings()).onlineRankingsEnabled, true);
});

test('invalid persisted preferences disable posting until the player changes the setting', async () => {
  const settingsService = await settingsServicePromise;
  const originalWarn = console.warn;
  console.warn = () => undefined;
  values.set('app_settings', JSON.stringify({ onlineRankingsEnabled: 'yes' }));
  try {
    const privateDefaults = { ...settingsService.DEFAULT_SETTINGS, onlineRankingsEnabled: false };
    assert.deepEqual(await settingsService.loadSettings(), privateDefaults);
    await assert.rejects(
      settingsService.withRankingPostingAllowed(async () => {assert.fail('invalid settings must not allow submission');}),
      settingsService.RankingPostingDisabledError,
    );
    assert.deepEqual(await settingsService.updateSettings({ darkMode: true }), { ...privateDefaults, darkMode: true });
    await settingsService.updateSettings({ onlineRankingsEnabled: true });
    assert.equal(await settingsService.withRankingPostingAllowed(async () => 'allowed'), 'allowed');
  } finally {
    console.warn = originalWarn;
  }
});
