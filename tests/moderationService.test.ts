import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { GameMode } from '../src/types';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
  get length() {return values.size;},
  clear: () => values.clear(), getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => values.delete(key),
  setItem: (key: string, value: string) => {values.set(key, String(value));},
} } });
process.env.EXPO_PUBLIC_RANKINGS_API_URL = 'https://rankings.test';
const servicePromise = import('../src/services/moderationService');
const rankingPromise = import('../src/services/rankingService');
const block = { id: '11111111-1111-4111-8111-111111111111', rankingId: 'score-a', playerName: '選手', createdAt: '2026-10-23T00:00:00.000Z' };
beforeEach(() => {values.clear();});

test('cross-tab block changes notify subscribers once and detach the storage listener', async () => {
  const service = await servicePromise;
  const callbacks = new Map<string, EventListener>();
  let added = 0;
  let removed = 0;
  Object.defineProperty(window, 'addEventListener', { configurable: true, value: (name: string, callback: EventListener) => {
    added += 1; callbacks.set(name, callback);
  } });
  Object.defineProperty(window, 'removeEventListener', { configurable: true, value: (name: string) => {
    removed += 1; callbacks.delete(name);
  } });
  let first = 0;
  let second = 0;
  const unsubscribeFirst = service.subscribeModerationChanges(() => {first += 1;});
  const unsubscribeSecond = service.subscribeModerationChanges(() => {second += 1;});
  try {
    const initialRevision = service.getModerationRevision();
    const emit = (key: string | null) => callbacks.get('storage')?.({ key } as StorageEvent);
    emit('unrelated');
    assert.equal(service.getModerationRevision(), initialRevision);
    emit('strawberry_player_blocks_v1');
    assert.equal(service.getModerationRevision(), initialRevision + 1);
    assert.deepEqual([first, second, added], [1, 1, 1]);
    unsubscribeFirst();
    emit(null);
    assert.deepEqual([first, second, removed], [1, 2, 0]);
    unsubscribeSecond();
    assert.equal(removed, 1);
    assert.equal(callbacks.size, 0);
  } finally {
    unsubscribeFirst(); unsubscribeSecond();
    Reflect.deleteProperty(window, 'addEventListener');
    Reflect.deleteProperty(window, 'removeEventListener');
  }
});

test('block responses are strictly parsed before saving and never accept owner hashes', async () => {
  const service = await servicePromise;
  assert.deepEqual(service.parsePlayerBlocks([block]), [block]);
  for (const value of [null, {}, [null], [{ ...block, id: 'bad' }], [{ ...block, id: '-'.repeat(36) }],
    [{ ...block, rankingId: 1 }], [{ ...block, rankingId: '' }], [{ ...block, rankingId: '  ' }], [block, block],
    [{ ...block, playerName: 'あ'.repeat(13) }], [{ ...block, createdAt: 'bad' }], Array(201).fill(block)]) {
    assert.throws(() => service.parsePlayerBlocks(value), /Invalid block/);
  }
  assert.deepEqual(service.parsePlayerBlocks([{ ...block, owner_hash: 'not-public' }]), [block]);
});

test('an invalid remote block list cannot replace previously saved blocks', async () => {
  const service = await servicePromise;
  const key = 'strawberry_player_blocks_v1';
  const original = JSON.stringify([block]);
  values.set('player_private_token_v1', block.id);
  values.set(key, original);
  globalThis.fetch = async () => Response.json([{ ...block, rankingId: '' }]);
  await assert.rejects(service.refreshPlayerBlocks(), /Invalid block/);
  assert.equal(values.get(key), original);
});

test('a saved block cannot be refreshed or removed with a newly generated identity', async () => {
  const service = await servicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  values.set('strawberry_player_blocks_v1', JSON.stringify([block]));
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  await assert.rejects(service.refreshPlayerBlocks(), InvalidPlayerIdentityError);
  await assert.rejects(service.unblockRankingPlayer(block.id), InvalidPlayerIdentityError);
  assert.equal(requests, 0);
  assert.equal(values.has('player_private_token_v1'), false);
  assert.deepEqual(await service.loadPlayerBlocks(), [block]);
});

test('reports send only the ranking ID and enumerated reason with private credentials', async () => {
  const service = await servicePromise;
  const seen: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = async (input, init) => {seen.push({ url: String(input), init }); return Response.json({ id: 'receipt', status: 'received' });};
  await service.reportRankingName('score-a', 'offensive');
  assert.equal(seen[0].url, 'https://rankings.test/ranking-reports');
  assert.deepEqual(JSON.parse(String(seen[0].init?.body)), { rankingId: 'score-a', reason: 'offensive' });
  assert.match(new Headers(seen[0].init?.headers).get('authorization') ?? '', /^Bearer [0-9a-f-]{36}$/);
  globalThis.fetch = async () => Response.json({ status: 'unknown' });
  await assert.rejects(service.reportRankingName('score-a', 'other'), /Invalid report receipt/);
});

test('block and unblock refresh persisted preferences and invalidate public caches without deleting private history or queued scores', async () => {
  const service = await servicePromise;
  values.set('player_private_token_v1', block.id);
  values.set('public_v3_strawberry_game_rankings', '[{"id":"old"}]');
  values.set('public_v3_island_game_rankings_kanto', '[{"id":"old"}]');
  values.set('strawberry_player_history_v2_strawberry_rush', '[{"id":"mine"}]');
  values.set('strawberry_pending_scores_v1', '[{"submissionId":"queued"}]');
  let changes = 0;
  const unsubscribe = service.subscribeModerationChanges(() => {changes += 1;});
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    methods.push(init?.method ?? 'GET');
    return Response.json(init?.method === 'DELETE' ? [] : [block]);
  };
  assert.deepEqual(await service.blockRankingPlayer('score-a'), [block]);
  assert.equal(values.has('public_v3_strawberry_game_rankings'), false);
  assert.equal(values.has('public_v3_island_game_rankings_kanto'), false);
  assert.equal(values.get('strawberry_player_history_v2_strawberry_rush'), '[{"id":"mine"}]');
  assert.equal(values.get('strawberry_pending_scores_v1'), '[{"submissionId":"queued"}]');
  assert.deepEqual(await service.loadPlayerBlocks(), [block]);
  assert.deepEqual(await service.refreshPlayerBlocks(), [block]);
  assert.deepEqual(await service.unblockRankingPlayer(block.id), []);
  assert.equal(changes, 2);
  unsubscribe();
  await service.clearLocalModerationData();
  assert.equal(changes, 2);
  assert.deepEqual(await service.loadPlayerBlocks(), []);
  assert.deepEqual(methods, ['POST', 'GET', 'DELETE']);
});

test('offline fallback never revives other users from stale caches when any block is active or block storage is corrupt', async () => {
  const ranking = await rankingPromise;
  const entries = [
    { id: 'score-b', playerName: '他人', score: 10, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt },
    { id: 'mine', playerName: '本人', score: 5, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt, isCurrentPlayer: true },
  ];
  values.set('public_v3_strawberry_game_rankings', JSON.stringify(entries));
  globalThis.fetch = async () => Response.json({ error: 'offline' }, { status: 403 });
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    for (const prefs of [JSON.stringify([block]), '{corrupt']) {
      values.set('strawberry_player_blocks_v1', prefs);
      const result = await ranking.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
      assert.deepEqual(result.entries.map((entry) => entry.id), ['mine']);
      assert.equal(result.stale, true);
    }
  } finally {console.warn = warn;}
});

test('a block remains fail-closed when saving it and clearing the cache both fail', async () => {
  const service = await servicePromise;
  const ranking = await rankingPromise;
  const cacheKey = 'public_v3_strawberry_game_rankings';
  values.set('player_private_token_v1', block.id);
  values.set(cacheKey, JSON.stringify([
    { id: 'score-a', playerName: '選手', score: 10, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt },
    { id: 'mine', playerName: '本人', score: 5, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt, isCurrentPlayer: true },
  ]));
  const storage = window.localStorage;
  const originalSet = storage.setItem;
  const originalRemove = storage.removeItem;
  const originalWarn = console.warn;
  storage.setItem = (key, value) => {
    if (key === 'strawberry_player_blocks_v1') {throw new Error('storage unavailable');}
    originalSet(key, value);
  };
  storage.removeItem = (key) => {
    if (key === cacheKey) {throw new Error('cache unavailable');}
    originalRemove(key);
  };
  console.warn = () => undefined;
  globalThis.fetch = async (input, init) => String(input).includes('/players/me/blocks') && init?.method === 'POST'
    ? Response.json([block]) : Response.json({ error: 'offline' }, { status: 503, headers: { 'retry-after': '0' } });
  try {
    await assert.rejects(service.blockRankingPlayer('score-a'), service.ModerationPersistenceError);
    const result = await ranking.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
    assert.deepEqual(result.entries.map(({ id }) => id), ['mine']);
    assert.equal(service.isModerationCacheUncertain(), true);
    storage.setItem = originalSet;
    storage.removeItem = originalRemove;
    globalThis.fetch = async () => Response.json([block]);
    assert.deepEqual(await service.refreshPlayerBlocks(), [block]);
    assert.equal(service.isModerationCacheUncertain(), false);
    assert.deepEqual(await service.loadPlayerBlocks(), [block]);
  } finally {
    storage.setItem = originalSet;
    storage.removeItem = originalRemove;
    console.warn = originalWarn;
    await service.clearLocalModerationData();
  }
});

for (const action of ['block', 'unblock'] as const) {
  test(`an uncertain ${action} response hides cached players until the block list is refreshed`, async () => {
    const service = await servicePromise;
    const ranking = await rankingPromise;
    values.set('player_private_token_v1', block.id);
    values.set('public_v3_strawberry_game_rankings', JSON.stringify([
      { id: 'score-a', playerName: '選手', score: 10, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt },
      { id: 'mine', playerName: '本人', score: 5, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt, isCurrentPlayer: true },
    ]));
    if (action === 'unblock') {values.set('strawberry_player_blocks_v1', JSON.stringify([block]));}
    globalThis.fetch = async () => Response.json({ error: 'unavailable' }, { status: 503, headers: { 'retry-after': '60' } });
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      await assert.rejects(action === 'block' ? service.blockRankingPlayer('score-a') : service.unblockRankingPlayer(block.id));
      assert.equal(service.isModerationCacheUncertain(), true);
      const result = await ranking.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
      assert.deepEqual(result.entries.map(({ id }) => id), ['mine']);
      globalThis.fetch = async () => Response.json(action === 'block' ? [block] : []);
      await service.refreshPlayerBlocks();
      assert.equal(service.isModerationCacheUncertain(), false);
      assert.deepEqual(await service.loadPlayerBlocks(), action === 'block' ? [block] : []);
    } finally {
      console.warn = warn;
      await service.clearLocalModerationData();
    }
  });
}

test('deleting player data clears local blocks and notifies ranking views', async () => {
  const service = await servicePromise;
  const ranking = await rankingPromise;
  values.set('strawberry_player_blocks_v1', JSON.stringify([block]));
  values.set('player_private_token_v1', block.id);
  let notified = 0;
  const unsubscribe = service.subscribeModerationChanges(() => {notified += 1;});
  globalThis.fetch = async () => Response.json({ deleted: 0 });
  await ranking.deletePlayerRankingData();
  assert.equal(values.has('strawberry_player_blocks_v1'), false);
  assert.equal(values.has('player_private_token_v1'), false);
  assert.equal(notified, 1);
  unsubscribe();
});

for (const action of ['report', 'block', 'unblock'] as const) {
test(`deletion waits for an in-flight ${action} before removing player data`, { timeout: 5_000 }, async () => {
  const service = await servicePromise;
  const ranking = await rankingPromise;
  values.set('player_private_token_v1', block.id);
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const paths: string[] = [];
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    paths.push(path);
    if (path === '/players/me/scores') {return Response.json({ deleted: 0 });}
    markStarted();
    await held;
    return Response.json(action === 'report' ? { status: 'received' } : action === 'block' ? [block] : []);
  };
  const operation = action === 'report' ? service.reportRankingName('score-a', 'other')
    : action === 'block' ? service.blockRankingPlayer('score-a') : service.unblockRankingPlayer(block.id);
  let deletion: Promise<number> | undefined;
  try {
    await started;
    deletion = ranking.deletePlayerRankingData();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(paths.includes('/players/me/scores'), false);
    release();
    await operation;
    await deletion;
    assert.equal(paths.at(-1), '/players/me/scores');
    assert.equal(values.has('player_private_token_v1'), false);
    assert.equal(values.has('strawberry_player_blocks_v1'), false);
  } finally {release(); await operation.catch(() => undefined); await deletion?.catch(() => undefined);}
});
}

for (const action of ['report', 'block', 'unblock'] as const) {
test(`a ${action} started during deletion does not recreate player data`, { timeout: 5_000 }, async () => {
  const service = await servicePromise;
  const ranking = await rankingPromise;
  values.set('player_private_token_v1', block.id);
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const paths: string[] = [];
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    paths.push(path);
    if (path !== '/players/me/scores') {throw new Error('Unexpected moderation request');}
    markStarted();
    await held;
    return Response.json({ deleted: 0 });
  };
  const deletion = ranking.deletePlayerRankingData();
  try {
    await started;
    const operation = action === 'report' ? service.reportRankingName('score-a', 'other')
      : action === 'block' ? service.blockRankingPlayer('score-a') : service.unblockRankingPlayer(block.id);
    const rejected = assert.rejects(operation, /Player data was deleted/);
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await deletion;
    await rejected;
    assert.deepEqual(paths, ['/players/me/scores']);
    assert.equal(values.has('player_private_token_v1'), false);
  } finally {release(); await deletion.catch(() => undefined);}
});
}

test('corrupt player revision prevents moderation from creating an identity or request', async () => {
  const service = await servicePromise;
  values.set('strawberry_player_data_revision_v1', 'invalid');
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  await assert.rejects(service.reportRankingName('score-a', 'other'), /Invalid player data revision/);
  await assert.rejects(service.blockRankingPlayer('score-a'), /Invalid player data revision/);
  await assert.rejects(service.unblockRankingPlayer(block.id), /Invalid player data revision/);
  assert.equal(requests, 0);
  assert.equal(values.has('player_private_token_v1'), false);
});

for (const action of ['block', 'unblock'] as const) {
test(`${action} does not report success after the stored identity changes`, async () => {
  const service = await servicePromise;
  values.set('player_private_token_v1', block.id);
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  globalThis.fetch = async () => {
    markStarted();
    await held;
    return Response.json(action === 'block' ? [block] : []);
  };
  const operation = action === 'block' ? service.blockRankingPlayer('score-a') : service.unblockRankingPlayer(block.id);
  const rejected = assert.rejects(operation, service.PlayerDataChangedError);
  try {
    await started;
    values.delete('player_private_token_v1');
    release();
    await rejected;
    assert.equal(values.has('strawberry_player_blocks_v1'), false);
  } finally {release(); await rejected;}
});
}

test('a leaderboard response started before a block change cannot resurrect outdated entries', async () => {
  const service = await servicePromise;
  const ranking = await rankingPromise;
  let finishRead: ((response: Response) => void) | undefined;
  globalThis.fetch = async (url) => String(url).includes('/rankings?')
    ? new Promise<Response>((resolve) => {finishRead = resolve;}) : Response.json([block]);
  const reading = ranking.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
  while (!finishRead) {await new Promise((resolve) => setTimeout(resolve, 1));}
  await service.blockRankingPlayer('score-a');
  finishRead(Response.json([{ id: 'different-old-score', playerName: '古い名前', score: 10, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: block.createdAt }]));
  assert.deepEqual((await reading).entries, []);
});

test('a stale block-list response cannot undo a newer block', async () => {
  const service = await servicePromise;
  values.set('player_private_token_v1', block.id);
  let finishRead!: (response: Response) => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  globalThis.fetch = async (_input, init) => {
    if (init?.method === 'POST') {return Response.json([block]);}
    markStarted();
    return new Promise<Response>((resolve) => {finishRead = resolve;});
  };
  const refreshing = service.refreshPlayerBlocks();
  await started;
  await service.blockRankingPlayer('score-a');
  finishRead(Response.json([]));
  assert.deepEqual(await refreshing, [block]);
  assert.deepEqual(await service.loadPlayerBlocks(), [block]);
});
