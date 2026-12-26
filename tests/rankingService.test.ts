import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameMode, IslandRegion, RankingPeriod } from '../src/types';

const values = new Map<string, string>();
const localStorage = {
  get length() {
    return values.size;
  },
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
process.env.EXPO_PUBLIC_RANKINGS_API_URL = 'https://rankings.test';

const rankingServicePromise = import('../src/services/rankingService');

const verifiedSession = (
  gameType: 'strawberry_rush' | 'island_rush' | 'flag_rush' | 'color_rush',
  islandRegion: IslandRegion = IslandRegion.ALL,
) => ({
  id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  gameType,
  islandRegion,
  startedAt: new Date(Date.now() - 30_000).toISOString(),
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
});

beforeEach(() => {
  values.clear();
});

test('device storage locks serialize one key, allow other keys and recover after errors', async () => {
  const { withDeviceStorageLock } = await import('../src/services/deviceStorageLock');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const events: string[] = [];
  const first = withDeviceStorageLock('test-a', async () => {events.push('first'); await held; throw new Error('failed');});
  const rejected = assert.rejects(first, /failed/);
  const second = withDeviceStorageLock('test-a', async () => {events.push('second');});
  await withDeviceStorageLock('test-b', async () => {events.push('other');});
  assert.deepEqual(events, ['first', 'other']);
  release();
  await rejected;
  await second;
  assert.deepEqual(events, ['first', 'other', 'second']);
});

for (const operation of ['public cache', 'local rankings', 'player deletion'] as const) {
test(`${operation} waits for every started removal before reporting a storage error`, { timeout: 5000 }, async () => {
  const { withDeviceStorageLock } = await import('../src/services/deviceStorageLock');
  const { clearLocalRankingData, clearPublicRankingSnapshots } = await import('../src/services/rankingLocalStore');
  const service = await rankingServicePromise;
  const lockedKey = 'strawberry:ranking-storage:public_v3_flag_game_rankings';
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const blocker = withDeviceStorageLock(lockedKey, async () => {markStarted(); await held;});
  await started;
  const original = localStorage.removeItem;
  let markFailure!: () => void;
  const failedRemoval = new Promise<void>((resolve) => {markFailure = resolve;});
  localStorage.removeItem = (key) => {
    if (key === 'public_v3_strawberry_game_rankings') {markFailure(); throw new Error('storage unavailable');}
    return original(key);
  };
  let finished = false;
  const result = (operation === 'public cache' ? clearPublicRankingSnapshots()
    : operation === 'local rankings' ? clearLocalRankingData() : service.deletePlayerRankingData())
    .then(() => null, (error: unknown) => error).finally(() => {finished = true;});
  try {
    await failedRemoval;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(finished, false);
    release();
    await blocker;
    assert.match(String(await result), /storage unavailable/);
    assert.equal(finished, true);
  } finally {
    release();
    localStorage.removeItem = original;
    await blocker;
    await result;
  }
});
}

for (const invalidRevision of ['invalid', String(Number.MAX_SAFE_INTEGER)]) {
test(`player data can be deleted when its revision is ${invalidRevision}`, async () => {
  const service = await rankingServicePromise;
  const revision = await import('../src/services/playerDataRevision');
  values.set('strawberry_player_data_revision_v1', invalidRevision);
  values.set('strawberry_player_history_v2_flag_rush', '[]');
  values.set('strawberry_pending_retry_after_v1', String(Date.now() + 60_000));
  assert.equal(await service.deletePlayerRankingData(), 0);
  assert.equal(values.has('strawberry_player_history_v2_flag_rush'), false);
  assert.equal(values.has('strawberry_pending_retry_after_v1'), false);
  assert.equal(values.get('strawberry_player_data_revision_v1'), invalidRevision === 'invalid' ? 'invalid-again' : 'invalid');
  await assert.rejects(revision.getPlayerDataRevision(), /Invalid player data revision/);
});
}

test('deletion reports failure if it cannot persist the invalidation marker', async () => {
  const service = await rankingServicePromise;
  values.set('strawberry_player_data_revision_v1', 'invalid');
  values.set('strawberry_player_history_v2_flag_rush', '[]');
  const original = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === 'strawberry_player_data_revision_v1') {throw new Error('storage unavailable');}
    original(key, value);
  };
  try {
    await assert.rejects(service.deletePlayerRankingData(), /storage unavailable/);
    assert.equal(values.has('strawberry_player_history_v2_flag_rush'), true);
  } finally {localStorage.setItem = original;}
});

test('deletion preserves local data when the stored identity is malformed', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  values.set('player_private_token_v1', 'broken-identity');
  values.set('strawberry_player_history_v2_flag_rush', '[]');
  await assert.rejects(service.deletePlayerRankingData(), InvalidPlayerIdentityError);
  assert.equal(values.get('player_private_token_v1'), 'broken-identity');
  assert.equal(values.get('strawberry_player_history_v2_flag_rush'), '[]');
});

for (const failedKey of ['strawberry_pending_scores_v1', 'strawberry_player_blocks_v1']) {
test(`deletion retains the identity and can retry after ${failedKey} removal fails`, async () => {
  const service = await rankingServicePromise;
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const pending = JSON.stringify([{ submissionId: 'retry-queue', playerName: '本人', score: 1,
    gameType: 'flag_rush', islandRegion: 'all', durationMs: 30_000, createdAt: '2026-01-01T00:00:00.000Z' }]);
  const blocks = JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111', rankingId: 'other-score',
    playerName: '対象', createdAt: '2026-01-01T00:00:00.000Z' }]);
  values.set('player_private_token_v1', token);
  values.set('strawberry_pending_scores_v1', pending);
  values.set('strawberry_player_blocks_v1', blocks);
  globalThis.fetch = async () => Response.json({ deleted: 0 });
  const originalRemove = localStorage.removeItem;
  let fail = true;
  localStorage.removeItem = (key) => {
    if (key === failedKey && fail) {throw new Error('storage unavailable');}
    return originalRemove(key);
  };
  try {
    await assert.rejects(service.deletePlayerRankingData(), /storage unavailable/);
    assert.equal(values.get('player_private_token_v1'), token);
    assert.equal(values.has(failedKey), true);
    fail = false;
    assert.equal(await service.deletePlayerRankingData(), 0);
    assert.equal(values.has('player_private_token_v1'), false);
    assert.equal(values.has(failedKey), false);
  } finally {localStorage.removeItem = originalRemove;}
});
}

test('a delayed identity-scoped write cannot restore data while deletion clears local storage', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  const identity = await import('../src/services/playerIdentityService');
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  values.set('player_private_token_v1', token);
  globalThis.fetch = async () => Response.json({ deleted: 0 });
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const entered = new Promise<void>((resolve) => {started = resolve;});
  const deletion = service.deletePlayerRankingData(async () => {started(); await held;});
  try {
    await entered;
    let finished = false;
    const staleWrite = identity.updateForPlayerToken(token, async () => {
      localStorage.setItem('strawberry_player_history_v2_flag_rush', 'restored');
    }).then((result) => {finished = true; return result;});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(finished, false);
    release();
    await deletion;
    assert.equal(await staleWrite, false);
    assert.equal(values.has('strawberry_player_history_v2_flag_rush'), false);
  } finally {release(); await deletion;}
});

for (const deleted of [-1, Number.MAX_SAFE_INTEGER + 1]) {
test(`an invalid deletion count ${deleted} preserves the identity and local data`, async () => {
  const service = await rankingServicePromise;
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const history = JSON.stringify([{ id: 'saved-score', playerName: '本人', score: 1,
    gameType: 'flag_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z' }]);
  values.set('player_private_token_v1', token);
  values.set('strawberry_player_history_v2_flag_rush', history);
  values.set('player_name', '本人');
  values.set('strawberry_player_data_revision_v1', '1');
  globalThis.fetch = async () => Response.json({ deleted });
  await assert.rejects(service.deletePlayerRankingData(), /invalid response/i);
  assert.equal(values.get('player_private_token_v1'), token);
  assert.equal(values.get('strawberry_player_history_v2_flag_rush'), history);
  assert.equal(values.get('player_name'), '本人');
  assert.equal(values.get('strawberry_player_data_revision_v1'), '1');
});
}

test('deletion preserves pending scores when their original identity is missing', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  values.set('strawberry_pending_scores_v1', '[{"saved":true}]');
  await assert.rejects(service.deletePlayerRankingData(), InvalidPlayerIdentityError);
  assert.equal(values.get('strawberry_pending_scores_v1'), '[{"saved":true}]');
  assert.equal(values.has('player_private_token_v1'), false);
});

test('pending scores remain intact and report a malformed identity during synchronization', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  const { clearPendingSyncDelay } = await import('../src/services/rankingRetryDelay');
  await clearPendingSyncDelay();
  const pending = [{ submissionId: 'queued-damaged-identity', playerName: '保存待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: IslandRegion.ALL, durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString() }];
  values.set('player_private_token_v1', 'broken-identity');
  values.set('strawberry_pending_scores_v1', JSON.stringify(pending));
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json({});};
  await assert.rejects(service.syncPendingScores(), InvalidPlayerIdentityError);
  assert.equal(requests, 0);
  assert.equal(values.get('player_private_token_v1'), 'broken-identity');
  assert.deepEqual(JSON.parse(values.get('strawberry_pending_scores_v1') ?? 'null'), pending);
});

test('a legacy queue keeps its only credential when the player identity is missing', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  const { clearPendingSyncDelay } = await import('../src/services/rankingRetryDelay');
  await clearPendingSyncDelay();
  const stored = JSON.stringify([{ submissionId: 'legacy-orphaned', playerName: '保存待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: IslandRegion.ALL, durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    playerToken: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }]);
  values.set('strawberry_pending_scores_v1', stored);
  await assert.rejects(service.syncPendingScores(), InvalidPlayerIdentityError);
  assert.equal(values.get('strawberry_pending_scores_v1'), stored);
  assert.equal(values.has('player_private_token_v1'), false);
});

test('a legacy queue with a different credential is preserved and never submitted', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerIdentityError } = await import('../src/services/playerIdentityService');
  const { clearPendingSyncDelay } = await import('../src/services/rankingRetryDelay');
  await clearPendingSyncDelay();
  const stored = JSON.stringify([{ submissionId: 'legacy-other-owner', playerName: '保存待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: IslandRegion.ALL, durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    playerToken: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }]);
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', stored);
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json({});};
  await assert.rejects(service.syncPendingScores(), InvalidPlayerIdentityError);
  await assert.rejects(service.deletePlayerRankingData(), InvalidPlayerIdentityError);
  assert.equal(requests, 0);
  assert.equal(values.get('strawberry_pending_scores_v1'), stored);
});

test('player name is only saved for the active data revision', async () => {
  const { savePlayerNameForRevision } = await import('../src/services/playerService');
  const revision = await import('../src/services/playerDataRevision');
  const old = await revision.getPlayerDataRevision();
  assert.equal(await savePlayerNameForRevision('同じ名前', '同じ名前', old), true);
  assert.equal(await savePlayerNameForRevision('保存不可', '', null), true);
  assert.equal(values.has('player_name'), false);
  await revision.withPlayerDataDeletion(async (invalidate) => {await invalidate();});
  assert.equal(await savePlayerNameForRevision('古い名前', '', old), false);
  assert.equal(values.has('player_name'), false);
  assert.equal(await savePlayerNameForRevision('新しい名前', '', await revision.getPlayerDataRevision()), true);
  assert.equal(values.get('player_name'), '新しい名前');
});

test('a new player name waits until deletion finishes clearing the old name', { timeout: 5000 }, async () => {
  const service = await rankingServicePromise;
  const { clearPlayerName, savePlayerNameForRevision } = await import('../src/services/playerService');
  const { readPlayerDataRevisionSnapshot } = await import('../src/services/playerDataRevision');
  values.set('player_name', '削除前');
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const deletion = service.deletePlayerRankingData(async () => {
    markStarted();
    await held;
    await clearPlayerName();
  });
  try {
    await started;
    const current = await readPlayerDataRevisionSnapshot();
    let saved = false;
    const saving = savePlayerNameForRevision('削除後', '', current).then((result) => {saved = result;});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved, false);
    assert.equal(values.get('player_name'), '削除前');
    release();
    await deletion;
    await saving;
    assert.equal(saved, true);
    assert.equal(values.get('player_name'), '削除後');
  } finally {release(); await deletion;}
});

test('deletion invalidates earlier games while new games may save', async () => {
  const revision = await import('../src/services/playerDataRevision');
  const old = await revision.getPlayerDataRevision();
  await revision.withPlayerDataDeletion(async (invalidate) => {await invalidate();});
  let writes = 0;
  assert.equal(await revision.saveForPlayerDataRevision(old, async () => {writes += 1; return 'saved';}), null);
  const current = await revision.getPlayerDataRevision();
  assert.equal(await revision.saveForPlayerDataRevision(current, async () => {writes += 1; return 'saved';}), 'saved');
  assert.equal(writes, 1);
  values.set('strawberry_player_data_revision_v1', 'invalid');
  await assert.rejects(revision.getPlayerDataRevision(), /Invalid player data revision/);
  values.delete('strawberry_player_data_revision_v1');
  assert.equal(await revision.getPlayerDataRevision(), 0);
});

for (const damaged of ['{', '{}', '[null]']) {
test(`damaged private history is not overwritten while saving: ${damaged}`, async () => {
  const { loadLocalPlayerHistory, mergeIntoLocalPlayerHistory, clearLocalRankingData } = await import('../src/services/rankingLocalStore');
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set(key, damaged);
  const entry = { id: 'new-score', playerName: '新規', score: 1, gameType: 'strawberry_rush' as const,
    islandRegion: IslandRegion.ALL, createdAt: new Date().toISOString() };
  await assert.rejects(loadLocalPlayerHistory('strawberry_rush'), /Invalid local player history/);
  await assert.rejects(mergeIntoLocalPlayerHistory('strawberry_rush', [entry]), /Invalid local player history/);
  assert.equal(values.get(key), damaged);
  await clearLocalRankingData();
  assert.equal(values.has(key), false);
});
}

test('remote history does not hide a damaged local history or replace it', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set(key, '{');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  globalThis.fetch = async () => Response.json([]);
  await assert.rejects(service.fetchPlayerScoreHistory(), /Invalid local player history/);
  assert.equal(values.get(key), '{');
  await assert.rejects(service.saveScoreForMode(GameMode.STRAWBERRY, '新規', 1, { durationMs: 30_000 }), /Invalid local player history/);
  assert.equal(values.get(key), '{');
});

test('pending queue waits for the browser-wide lock before reading or writing', async () => {
  const queue = await import('../src/services/rankingPendingQueue');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const requested: string[] = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks: { request: async (name: string, operation: () => Promise<unknown>) => {
      requested.push(name);
      await held;
      return operation();
    } } },
  });
  try {
    const write = queue.enqueuePendingScore({
      submissionId: 'held-score', playerName: '確認', score: 1,
      gameType: 'strawberry_rush', islandRegion: IslandRegion.ALL,
      durationMs: 30_000, createdAt: new Date().toISOString(),
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(requested, ['strawberry_pending_scores_v1']);
    assert.equal(values.has('strawberry_pending_scores_v1'), false);
    release();
    await write;
    assert.equal((await queue.loadPendingScores())[0]?.submissionId, 'held-score');
  } finally {
    release();
    if (original) {Object.defineProperty(globalThis, 'navigator', original);}
    else {Reflect.deleteProperty(globalThis, 'navigator');}
  }
});

test('game sessions are created with the local bearer token and requested scope', async () => {
  const rankingService = await rankingServicePromise;
  let requestBody: Record<string, unknown> | undefined;
  let authorization: string | null = null;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    authorization = new Headers(init?.headers).get('authorization');
    return Response.json({
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameType: requestBody.gameType,
      islandRegion: requestBody.islandRegion,
      startedAt: '2026-07-22T00:00:00.000Z',
      expiresAt: '2026-07-22T00:15:00.000Z',
    }, { status: 201 });
  };

  const session = await rankingService.createRankingGameSession(
    GameMode.ISLAND,
    IslandRegion.OKINAWA,
  );

  assert.equal(session?.islandRegion, IslandRegion.OKINAWA);
  assert.equal(requestBody?.gameType, 'island_rush');
  assert.match(String(authorization), /^Bearer [0-9a-f-]{36}$/i);
});

for (const [description, override] of [
  ['wrong game mode', { gameType: 'color_rush' }],
  ['wrong region', { islandRegion: 'kanto' }],
  ['unknown region', { islandRegion: 'shikokuu' }],
  ['missing region', { islandRegion: undefined }],
  ['null region', { islandRegion: null }],
  ['empty ID', { id: '' }],
  ['invalid ID', { id: 'not-a-uuid' }],
  ['expiry before start', { expiresAt: '2026-07-21T23:59:59.000Z' }],
  ['expiry at start', { expiresAt: '2026-07-22T00:00:00.000Z' }],
] as const) {
test(`a game session with ${description} is rejected before play`, async () => {
  const service = await rankingServicePromise;
  const valid = { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameType: 'island_rush', islandRegion: 'shikoku', startedAt: '2026-07-22T00:00:00.000Z',
    expiresAt: '2026-07-22T00:15:00.000Z' };
  globalThis.fetch = async () => Response.json({ ...valid, ...override }, { status: 201 });
  await assert.rejects(service.createRankingGameSession(GameMode.ISLAND, IslandRegion.SHIKOKU), /invalid game session/);
});
}

test('a mismatched response to a queued score keeps it until the same ID is confirmed', async () => {
  const service = await rankingServicePromise;
  const pending = { submissionId: 'queued-response-check', playerName: '本人', score: 3, gameType: 'flag_rush',
    islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString() };
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([pending]));
  const sentIds: string[] = [];
  let valid = false;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sentIds.push(String(body.submissionId));
    return Response.json({ id: body.submissionId, playerName: body.playerName, score: body.score,
      gameType: body.gameType, islandRegion: valid ? body.islandRegion : 'shikoku', createdAt: new Date().toISOString() });
  };
  assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 1, discarded: 0 });
  assert.equal(JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]')[0].submissionId, pending.submissionId);
  valid = true;
  assert.deepEqual(await service.syncPendingScores(), { synced: 1, pending: 0, discarded: 0 });
  assert.equal(sentIds.length, 3);
  assert.ok(sentIds.every((id) => id === pending.submissionId));
});

test('game session startup fails fast without retrying', async () => {
  const rankingService = await rankingServicePromise;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    throw new TypeError('offline');
  };

  await assert.rejects(
    rankingService.createRankingGameSession(GameMode.STRAWBERRY),
    /offline/,
  );
  assert.equal(attempts, 1);
});

test('name moderation is checked before a game and exposes its specific rejection code', async () => {
  const rankingService = await rankingServicePromise;
  const client = await import('../src/services/rankingsApiClient');
  let body: Record<string, unknown> = {};
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ error: '別の名前に変更してください。', code: 'NAME_NOT_ALLOWED' }, { status: 400 });
  };
  await assert.rejects(rankingService.createRankingGameSession(GameMode.FLAG, IslandRegion.ALL, '確認対象'),
    (error: unknown) => client.isRankingModerationError(error) && error.code === 'NAME_NOT_ALLOWED');
  assert.equal(body.playerName, '確認対象');
  assert.equal(client.isRankingModerationError(new client.RankingsApiError('restricted', 403, undefined, 'PLAYER_RESTRICTED')), true);
  assert.equal(client.isRankingModerationError(new client.RankingsApiError('network')), false);
  assert.equal(client.isRankingModerationError(new Error('NAME_NOT_ALLOWED')), false);
});

test('leaderboard reads retry a throttled response using Retry-After', async () => {
  const rankingService = await rankingServicePromise;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return Response.json(
        { error: 'Too many requests.' },
        { status: 429, headers: { 'retry-after': '0' } },
      );
    }
    return Response.json([]);
  };

  const result = await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);

  assert.equal(attempts, 2);
  assert.deepEqual(result.entries, []);
  assert.equal(result.source, 'remote');
});

test('ranking requests reject redirects and omit cookies even when a caller requests otherwise', async () => {
  const { apiRequest } = await import('../src/services/rankingsApiClient');
  let redirect: RequestRedirect | undefined;
  let credentials: RequestCredentials | undefined;
  globalThis.fetch = async (_input, init) => {redirect = init?.redirect; credentials = init?.credentials; return Response.json({ ok: true });};
  await apiRequest('/rankings', (body) => body, { redirect: 'follow', credentials: 'include' });
  assert.equal(redirect, 'error');
  assert.equal(credentials, 'omit');
});

test('a fresh leaderboard read uses the player token to request primary consistency', async () => {
  const rankingService = await rankingServicePromise;
  const playerToken = '01234567-89ab-4cde-8f01-23456789abcd';
  values.set('player_private_token_v1', playerToken);
  let authorization: string | null = null;
  let cacheMode: RequestCache | undefined;
  globalThis.fetch = async (_input, init) => {
    authorization = new Headers(init?.headers).get('authorization');
    cacheMode = init?.cache;
    return Response.json([]);
  };

  await rankingService.fetchRankingsForModeWithStatus(
    GameMode.STRAWBERRY,
    RankingPeriod.ALL,
    IslandRegion.ALL,
    { requireFresh: true },
  );

  assert.equal(authorization, `Bearer ${playerToken}`);
  assert.equal(cacheMode, 'no-store');
});

test('a game without a verified session remains local and is not submitted', async () => {
  const rankingService = await rankingServicePromise;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error('score submission must not be attempted');
  };

  const saved = await rankingService.saveScoreForMode(
    GameMode.COLOR,
    'オフライン',
    2,
    { durationMs: 30_000 },
  );

  assert.equal(requests, 0);
  assert.equal(saved.publication, 'local');
  assert.equal(saved.reason, 'no-session');
});

test('stored opt-out blocks new sessions, submissions, and background sync even from a stale caller', async () => {
  const service = await rankingServicePromise;
  const { updateSettings } = await import('../src/services/settingsService');
  const session = verifiedSession('flag_rush');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'waiting', playerName: '送信待ち', score: 3, durationMs: 30_000,
    gameType: 'flag_rush', islandRegion: IslandRegion.ALL, createdAt: new Date().toISOString(),
    gameSessionId: session.id, gameSessionExpiresAt: session.expiresAt,
  }]));
  const requests: string[] = [];
  globalThis.fetch = async (input) => {requests.push(String(input)); return Response.json([]);};
  await updateSettings({ onlineRankingsEnabled: false });
  assert.equal(await service.createRankingGameSession(GameMode.FLAG), null);
  const saved = await service.saveScoreForMode(GameMode.FLAG, '非公開', 2, { durationMs: 30_000, gameSession: session });
  assert.equal(saved.publication, 'local');
  assert.equal(saved.reason, 'posting-disabled');
  assert.deepEqual(await service.syncPendingScores({ onlineRankingsEnabled: true }), { synced: 0, pending: 1, discarded: 0 });
  assert.deepEqual(requests, []);
  await service.fetchRankingsForModeWithStatus(GameMode.FLAG);
  assert.equal(new URL(requests[0]).pathname, '/rankings');
});

test('disabling posting during a sent request prevents both retry and a new pending row', async () => {
  const service = await rankingServicePromise;
  const { updateSettings } = await import('../src/services/settingsService');
  let posts = 0;
  globalThis.fetch = async () => {
    posts += 1;
    await updateSettings({ onlineRankingsEnabled: false });
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'retry-after': '0' } });
  };
  const saved = await service.saveScoreForMode(GameMode.FLAG, '同期中', 3, {
    durationMs: 30_000, gameSession: verifiedSession('flag_rush'),
  });
  assert.equal(saved.publication, 'local');
  assert.equal(saved.reason, 'posting-disabled-after-send');
  assert.equal(posts, 1);
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
  assert.equal(values.has('strawberry_player_history_v2_flag_rush'), true);
});

test('an offline score is queued and synced with the same id', async () => {
  const rankingService = await rankingServicePromise;
  const originalWarn = console.warn;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    throw new TypeError('offline');
  };

  console.warn = () => undefined;
  const saved = await rankingService.saveScoreForMode(
    GameMode.STRAWBERRY,
    ' テスト ',
    12,
    { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') },
  ).finally(() => {
    console.warn = originalWarn;
  });
  assert.equal(saved.publication, 'pending');
  assert.equal(attempts, 2);
  const queued = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as Record<string, unknown>[];
  assert.equal(queued.length, 1);
  assert.equal('playerToken' in queued[0], false);

  let syncedBody: Record<string, unknown> | undefined;
  let syncedAuthorization: string | null = null;
  globalThis.fetch = async (_input, init) => {
    syncedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    syncedAuthorization = new Headers(init?.headers).get('authorization');
    return Response.json({
      id: syncedBody.submissionId,
      playerName: syncedBody.playerName,
      score: syncedBody.score,
      gameType: syncedBody.gameType,
      islandRegion: syncedBody.islandRegion,
      createdAt: '2026-07-21T00:00:00.000Z',
    }, { status: 201 });
  };

  const result = await rankingService.syncPendingScores();
  assert.equal(result.synced, 1);
  assert.equal(result.pending, 0);
  assert.equal(syncedBody?.submissionId, saved.entry.id);
  assert.equal(syncedBody?.playerName, 'テスト');
  assert.equal(syncedBody?.gameSessionId, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  assert.match(String(syncedAuthorization), /^Bearer [0-9a-f-]{36}$/i);
  assert.equal('playerToken' in (syncedBody ?? {}), false);
});

for (const source of ['initial submission', 'pending sync'] as const) {
test(`${source} honors Retry-After before retrying queued scores in this tab`, async () => {
  const service = await rankingServicePromise;
  const originalNow = Date.now;
  let now = 1_000_000_000_000 + (source === 'pending sync' ? 120_000 : 0);
  Date.now = () => now;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    return Response.json({ error: 'rate limited' }, { status: 429, headers: { 'retry-after': '60' } });
  };
  try {
    if (source === 'initial submission') {
      const saved = await service.saveScoreForMode(GameMode.STRAWBERRY, '待機', 1, {
        durationMs: 30_000, gameSession: verifiedSession('strawberry_rush'),
      });
      assert.equal(saved.publication, 'pending');
    } else {
      const session = verifiedSession('strawberry_rush');
      values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
      values.set('strawberry_pending_scores_v1', JSON.stringify([{
        submissionId: 'retry-after-test', playerName: '待機', score: 1, gameType: 'strawberry_rush',
        islandRegion: IslandRegion.ALL, durationMs: 30_000, createdAt: new Date(now).toISOString(),
        gameSessionId: session.id, gameSessionExpiresAt: session.expiresAt,
      }]));
      assert.equal((await service.syncPendingScores()).pending, 1);
    }
    assert.equal(attempts, 1);
    now += 59_999;
    assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 1, discarded: 0 });
    assert.equal(attempts, 1);
    now += 1;
    globalThis.fetch = async (_input, init) => {
      attempts += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ ...body, id: body.submissionId, createdAt: new Date(now).toISOString() });
    };
    assert.deepEqual(await service.syncPendingScores(), { synced: 1, pending: 0, discarded: 0 });
    assert.equal(attempts, 2);
  } finally {Date.now = originalNow;}
});
}

test('automatic synchronization does not send or create an identity when the data revision is corrupt', async () => {
  const service = await rankingServicePromise;
  values.set('strawberry_player_data_revision_v1', 'invalid');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'pending-corrupt-revision', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json({});};
  assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 1, discarded: 0 });
  assert.equal(requests, 0);
  assert.equal(values.has('player_private_token_v1'), false);
});

for (const scenario of ['accepted', 'expired', 'offline'] as const) {
test(`an expired queued score is reconciled with the server: ${scenario}`, async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_pending_scores_v1';
  const pending = {
    submissionId: 'expired-reconciliation', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date(Date.now() - 120_000).toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() - 60_000).toISOString(),
  };
  values.set(key, JSON.stringify([pending]));
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  let posts = 0;
  globalThis.fetch = async () => {
    posts += 1;
    if (scenario === 'offline') {return Response.json({ error: 'offline' }, { status: 503, headers: { 'retry-after': '0' } });}
    if (scenario === 'expired') {return Response.json({ error: 'Game session has expired.' }, { status: 409 });}
    return Response.json({ ...pending, id: pending.submissionId }, { status: 200 });
  };
  const result = await service.syncPendingScores();
  assert.ok(posts > 0);
  assert.deepEqual(result, scenario === 'accepted' ? { synced: 1, pending: 0, discarded: 0 }
    : scenario === 'expired' ? { synced: 0, pending: 0, discarded: 1 }
      : { synced: 0, pending: 1, discarded: 0 });
  assert.equal(JSON.parse(values.get(key) ?? '[]').length, scenario === 'offline' ? 1 : 0);
});
}

for (const scenario of ['accepted', 'expired', 'offline'] as const) {
test(`a session that appears expired on the device is checked by the server: ${scenario}`, async () => {
  const service = await rankingServicePromise;
  const session = { ...verifiedSession('strawberry_rush'), expiresAt: new Date(Date.now() - 60_000).toISOString() };
  let posts = 0;
  globalThis.fetch = async (_input, init) => {
    posts += 1;
    if (scenario === 'expired') {return Response.json({ error: 'Game session has expired.' }, { status: 409 });}
    if (scenario === 'offline') {return Response.json({ error: 'offline' }, { status: 503, headers: { 'retry-after': '0' } });}
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: 201 });
  };
  const result = await service.saveScoreForMode(GameMode.STRAWBERRY, '時計確認', 1, { durationMs: 30_000, gameSession: session });
  assert.ok(posts > 0);
  assert.equal(result.publication, scenario === 'accepted' ? 'published' : scenario === 'expired' ? 'local' : 'pending');
  if (result.publication === 'local') {assert.equal(result.reason, 'rejected');}
  const queued = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as unknown[];
  assert.equal(queued.length, scenario === 'offline' ? 1 : 0);
  assert.equal(JSON.parse(values.get('strawberry_player_history_v2_strawberry_rush') ?? '[]').length, 1);
});
}

for (const status of [400, 401, 403, 404, 405, 409, 413, 415, 422]) {
test(`an HTTP ${status} synchronization failure preserves queued scores until the API recovers`, async () => {
  const service = await rankingServicePromise;
  const score = {
    submissionId: `pending-http-${status}`, playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([score]));
  globalThis.fetch = async () => Response.json({ error: 'API unavailable' }, { status });
  assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 1, discarded: 0, blocked: true });
  assert.deepEqual(JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]'), [score]);
  globalThis.fetch = async () => Response.json({ ...score, id: score.submissionId });
  assert.deepEqual(await service.syncPendingScores(), { synced: 1, pending: 0, discarded: 0 });
});
}

for (const rejection of [
  { status: 400, error: 'Game session was not found.' },
  { status: 400, error: '不適切な名前', code: 'NAME_NOT_ALLOWED' },
  { status: 400, error: '表示文は変更可能', code: 'GAME_SESSION_NOT_FOUND' },
  { status: 409, error: '表示文は変更可能', code: 'GAME_SESSION_EXPIRED' },
  { status: 409, error: '表示文は変更可能', code: 'GAME_SESSION_USED' },
  { status: 409, error: '表示文は変更可能', code: 'SUBMISSION_ID_CONFLICT' },
  { status: 409, error: 'Game session has expired.' },
  { status: 409, error: 'Game session has already been used.' },
  { status: 409, error: 'Submission ID is already in use.' },
]) {
test(`a definitive API rejection is removed from the queue: ${rejection.error}`, async () => {
  const service = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'definitive-rejection', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  globalThis.fetch = async () => Response.json({ error: rejection.error, code: rejection.code }, { status: rejection.status });
  assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 0, discarded: 1 });
});
}

test('an unknown API error code does not discard a legacy-looking rejection', async () => {
  const service = await rankingServicePromise;
  const stored = JSON.stringify([{
    submissionId: 'unknown-api-code', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]);
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', stored);
  globalThis.fetch = async () => Response.json({ error: 'Game session has expired.', code: 'UNKNOWN_CODE' }, { status: 409 });
  assert.deepEqual(await service.syncPendingScores(), { synced: 0, pending: 1, discarded: 0, blocked: true });
  assert.equal(values.get('strawberry_pending_scores_v1'), stored);
});

test('completed queued scores are removed even when a later score is blocked', async () => {
  const service = await rankingServicePromise;
  const base = { playerName: '同期待ち', score: 1, gameType: 'strawberry_rush', islandRegion: 'all',
    durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString() };
  const scores = [{ ...base, submissionId: 'first-completed' }, { ...base, submissionId: 'second-blocked' }];
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify(scores));
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return body.submissionId === 'first-completed'
      ? Response.json({ ...body, id: body.submissionId, createdAt: base.createdAt })
      : Response.json({ error: 'unavailable' }, { status: 403 });
  };
  assert.deepEqual(await service.syncPendingScores(), { synced: 1, pending: 1, discarded: 0, blocked: true });
  assert.deepEqual(JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]'), [scores[1]]);
});

test('a late blocked response does not report a queue already discarded by the player', async () => {
  const service = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'blocked-after-discard', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let markStarted!: () => void;
  let finish!: (response: Response) => void;
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const response = new Promise<Response>((resolve) => {finish = resolve;});
  globalThis.fetch = async () => {markStarted(); return response;};
  const sync = service.syncPendingScores();
  try {
    await started;
    assert.equal(await service.discardPendingRankingScores(), 1);
  } finally {finish(Response.json({ error: 'unavailable' }, { status: 403 }));}
  assert.deepEqual(await sync, { synced: 0, pending: 0, discarded: 0 });
});

for (const damaged of ['{', '{}', '[null]']) {
test(`damaged pending data is preserved until explicitly discarded: ${damaged}`, async () => {
  const service = await rankingServicePromise;
  const queue = await import('../src/services/rankingPendingQueue');
  const key = 'strawberry_pending_scores_v1';
  values.set(key, damaged);
  await assert.rejects(queue.loadPendingScores(), /Invalid pending score data/);
  await assert.rejects(service.syncPendingScores(), /Invalid pending score data/);
  assert.equal(values.get(key), damaged);
  assert.equal(await service.discardPendingRankingScores(), null);
  assert.equal(values.has(key), false);
});
}

test('a discarded queued score is not sent after ranking is turned off and on', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  const { updateSettings } = await import('../src/services/settingsService');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'pending-before-opt-out', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: async (name: string, operation: () => Promise<unknown>) => {
      if (name === 'strawberry:player-identity-v1') {markStarted(); await held;}
      return operation();
    },
  } } });
  let posts = 0;
  globalThis.fetch = async () => {posts += 1; return Response.json({}, { status: 201 });};
  const sync = service.syncPendingScores();
  try {
    await started;
    await updateSettings({ onlineRankingsEnabled: false });
    assert.equal(await service.discardPendingRankingScores(), 1);
    await updateSettings({ onlineRankingsEnabled: true });
    release();
    await sync;
    assert.equal(posts, 0);
  } finally {
    release();
    await sync;
    if (originalNavigator) {Object.defineProperty(globalThis, 'navigator', originalNavigator);}
    else {Reflect.deleteProperty(globalThis, 'navigator');}
  }
});

test('a failed queued submission is not retried after opt-out and reenable', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  const { updateSettings } = await import('../src/services/settingsService');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'pending-before-retry', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  let posts = 0;
  globalThis.fetch = async () => {
    posts += 1;
    markStarted();
    await held;
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'retry-after': '0' } });
  };
  const sync = service.syncPendingScores();
  try {
    await started;
    await updateSettings({ onlineRankingsEnabled: false });
    assert.equal(await service.discardPendingRankingScores(), 1);
    await updateSettings({ onlineRankingsEnabled: true });
    release();
    await sync;
    assert.equal(posts, 1);
  } finally {release(); await sync;}
});

test('a new result can save between queued network submissions', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  const revision = await import('../src/services/playerDataRevision');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const seed = {
    playerName: '同期待ち', score: 1, gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  values.set('strawberry_pending_scores_v1', JSON.stringify(['first', 'second'].map((submissionId) => ({ ...seed, submissionId }))));
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  let markFirst!: () => void;
  let markSecond!: () => void;
  const firstHeld = new Promise<void>((resolve) => {releaseFirst = resolve;});
  const secondHeld = new Promise<void>((resolve) => {releaseSecond = resolve;});
  const firstStarted = new Promise<void>((resolve) => {markFirst = resolve;});
  const secondStarted = new Promise<void>((resolve) => {markSecond = resolve;});
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { submissionId: string };
    if (body.submissionId === 'first') {markFirst(); await firstHeld;} else {markSecond(); await secondHeld;}
    return Response.json({ ...seed, id: body.submissionId }, { status: 201 });
  };
  const sync = service.syncPendingScores();
  try {
    await firstStarted;
    const foreground = revision.saveForPlayerDataRevision(0, async () => 'foreground');
    releaseFirst();
    const next = await Promise.race([foreground, secondStarted.then(() => 'second')]);
    assert.equal(next, 'foreground');
    await foreground;
  } finally {
    releaseFirst(); releaseSecond();
    await sync;
  }
});

test('a deletion between queued submissions prevents the next submission', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  const revision = await import('../src/services/playerDataRevision');
  const queue = await import('../src/services/rankingPendingQueue');
  const identity = await import('../src/services/playerIdentityService');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const seed = {
    playerName: '同期待ち', score: 1, gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  values.set('strawberry_pending_scores_v1', JSON.stringify(['first', 'second'].map((submissionId) => ({ ...seed, submissionId }))));
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const posts: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { submissionId: string };
    posts.push(body.submissionId);
    markStarted();
    await held;
    return Response.json({ ...seed, id: body.submissionId }, { status: 201 });
  };
  const sync = service.syncPendingScores();
  let deletion: Promise<void> | undefined;
  try {
    await started;
    deletion = revision.withPlayerDataDeletion(async (invalidate) => {
      await invalidate();
      await identity.clearPlayerIdentity();
      await queue.clearPendingScores();
    });
  } finally {release();}
  await deletion;
  assert.deepEqual(await sync, { synced: 0, pending: 0, discarded: 0 });
  assert.deepEqual(posts, ['first']);
  assert.equal(values.has('player_private_token_v1'), false);
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
});

test('deletion waits for an in-flight queued synchronization without deadlocking', { timeout: 5_000 }, async () => {
  const service = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'pending-before-delete', playerName: '同期待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const method = init?.method ?? 'GET';
    methods.push(method);
    if (method === 'DELETE') {return Response.json({ deleted: 1 });}
    markStarted();
    await held;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: 201 });
  };
  const sync = service.syncPendingScores();
  let deletion: Promise<number> | undefined;
  try {
    await started;
    deletion = service.deletePlayerRankingData();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(methods, ['POST']);
  } finally {
    release();
    await sync;
  }
  assert.equal(await deletion, 1);
  assert.deepEqual(methods, ['POST', 'DELETE']);
  assert.equal(values.has('player_private_token_v1'), false);
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
  assert.equal(values.has('strawberry_player_history_v2_strawberry_rush'), false);
});

test('a score queued during synchronization is not overwritten by the sync result', async () => {
  const rankingService = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'sync_in_progress_score_0001',
    playerName: '同期中',
    score: 2,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: '2026-07-22T00:00:00.000Z',
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));

  let releaseSync!: () => void;
  let markSyncStarted!: () => void;
  let markNewScoreAttempted!: () => void;
  const syncRelease = new Promise<void>((resolve) => { releaseSync = resolve; });
  const syncStarted = new Promise<void>((resolve) => { markSyncStarted = resolve; });
  const newScoreAttempted = new Promise<void>((resolve) => { markNewScoreAttempted = resolve; });
  let newScoreAttempts = 0;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (body.playerName === '同期中') {
      markSyncStarted();
      await syncRelease;
      return Response.json({
        id: body.submissionId,
        playerName: body.playerName,
        score: body.score,
        gameType: body.gameType,
        islandRegion: body.islandRegion,
        createdAt: '2026-07-22T00:00:30.000Z',
      }, { status: 201 });
    }
    newScoreAttempts += 1;
    if (newScoreAttempts === 2) {
      markNewScoreAttempted();
    }
    throw new TypeError('offline');
  };

  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const syncing = rankingService.syncPendingScores();
    await syncStarted;
    const saving = rankingService.saveScoreForMode(
      GameMode.STRAWBERRY,
      '同時追加',
      3,
      { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') },
    );
    await newScoreAttempted;
    const saveResult = await saving;
    releaseSync();

    const syncResult = await syncing;
    const retained = JSON.parse(
      values.get('strawberry_pending_scores_v1') ?? '[]',
    ) as Record<string, unknown>[];

    assert.deepEqual(syncResult, { synced: 1, pending: 1, discarded: 0 });
    assert.equal(saveResult.publication, 'pending');
    assert.deepEqual(retained.map((score) => score.submissionId), [saveResult.entry.id]);
  } finally {
    console.warn = originalWarn;
    releaseSync();
  }
});

test('legacy pending scores are sanitized without losing a retryable score', async () => {
  const rankingService = await rankingServicePromise;
  values.set('player_private_token_v1', '01234567-89ab-4cde-8f01-23456789abcd');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'legacy_pending_score_0001',
    playerName: '旧キュー',
    score: 2,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: '2026-07-22T00:00:00.000Z',
    playerToken: '01234567-89ab-4cde-8f01-23456789abcd',
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  globalThis.fetch = async () => { throw new TypeError('offline'); };

  const result = await rankingService.syncPendingScores();
  const retained = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as Record<string, unknown>[];

  assert.deepEqual(result, { synced: 0, pending: 1, discarded: 0 });
  assert.equal(retained[0].submissionId, 'legacy_pending_score_0001');
  assert.equal('playerToken' in retained[0], false);
});

for (const [gameType, region] of [
  ['island_rush', 'shikokuu'], ['island_rush', null], ['island_rush', 3], ['flag_rush', 'shikoku'],
] as const) {
test(`a pending ${gameType} score with invalid region ${String(region)} is preserved without sending`, async () => {
  const service = await rankingServicePromise;
  const { InvalidPendingScoresError, loadPendingScores } = await import('../src/services/rankingPendingQueue');
  const key = 'strawberry_pending_scores_v1';
  const raw = JSON.stringify([{ submissionId: 'invalid-region-score', playerName: '記録', score: 1, gameType,
    islandRegion: region, durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString() }]);
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, raw);
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  await assert.rejects(loadPendingScores(), InvalidPendingScoresError);
  await assert.rejects(service.syncPendingScores(), InvalidPendingScoresError);
  assert.equal(requests, 0);
  assert.equal(values.get(key), raw);
});
}

test('a legacy pending island score with no region retains the nationwide default', async () => {
  const { loadPendingScores } = await import('../src/services/rankingPendingQueue');
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set('strawberry_pending_scores_v1', JSON.stringify([{ submissionId: 'legacy-island-score', playerName: '旧記録',
    score: 1, gameType: 'island_rush', durationMs: 30_000, createdAt: new Date().toISOString() }]));
  assert.equal((await loadPendingScores())[0].islandRegion, IslandRegion.ALL);
});

test('duplicate pending submission IDs are preserved without sending either score', async () => {
  const service = await rankingServicePromise;
  const { InvalidPendingScoresError, loadPendingScores } = await import('../src/services/rankingPendingQueue');
  const key = 'strawberry_pending_scores_v1';
  const raw = JSON.stringify([1, 2].map((score) => ({ submissionId: 'duplicate-pending-score', playerName: '記録', score,
    gameType: 'island_rush', islandRegion: 'shikoku', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString() })));
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, raw);
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  await assert.rejects(loadPendingScores(), InvalidPendingScoresError);
  await assert.rejects(service.syncPendingScores(), InvalidPendingScoresError);
  assert.equal(requests, 0);
  assert.equal(values.get(key), raw);
});

for (const [description, invalidField] of [
  ['empty submission ID', { submissionId: '' }], ['empty session ID', { gameSessionId: '' }],
  ['negative score', { score: -1 }], ['unsafe score', { score: Number.MAX_SAFE_INTEGER + 1 }],
  ['negative duration', { durationMs: -1 }], ['unsafe duration', { durationMs: Number.MAX_SAFE_INTEGER + 1 }],
  ['invalid timestamp', { createdAt: 'not-a-date' }],
] as const) {
test(`a pending score with ${description} is preserved without sending`, async () => {
  const service = await rankingServicePromise;
  const { InvalidPendingScoresError, loadPendingScores } = await import('../src/services/rankingPendingQueue');
  const key = 'strawberry_pending_scores_v1';
  const pending = { submissionId: 'pending-score-id', playerName: '記録', score: 1,
    gameType: 'island_rush', islandRegion: 'shikoku', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' };
  const raw = JSON.stringify([Object.assign(pending, invalidField)]);
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, raw);
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  await assert.rejects(loadPendingScores(), InvalidPendingScoresError);
  await assert.rejects(service.syncPendingScores(), InvalidPendingScoresError);
  assert.equal(requests, 0);
  assert.equal(values.get(key), raw);
});
}

test('turning off posting discards the remaining queue without waiting for an in-flight request', async () => {
  const service = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const seed = {
    playerName: '同期中',
    score: 2,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: '2026-07-22T00:00:00.000Z',
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  values.set('strawberry_pending_scores_v1', JSON.stringify(['first', 'second'].map((submissionId) => ({ ...seed, submissionId }))));
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const posts: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { submissionId: string };
    posts.push(body.submissionId);
    markStarted();
    await held;
    return Response.json({ ...seed, id: body.submissionId }, { status: 201 });
  };
  const syncing = service.syncPendingScores();
  try {
    await started;
    assert.equal(await service.discardPendingRankingScores(), 2);
  } finally {
    release();
    await syncing;
  }
  assert.deepEqual(posts, ['first']);
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
});

test('private history is durable before a public request settles, and rejected scores are never queued', async () => {
  const rankingService = await rankingServicePromise;
  let requestStarted!: () => void;
  let releaseRequest!: () => void;
  const started = new Promise<void>((resolve) => {requestStarted = resolve;});
  const held = new Promise<void>((resolve) => {releaseRequest = resolve;});
  globalThis.fetch = async () => {
    requestStarted();
    await held;
    return Response.json({ error: 'Rejected.' }, { status: 400 });
  };
  const saving = rankingService.saveScoreForMode(GameMode.FLAG, 'テスト', 3, {
    durationMs: 30_000, gameSession: verifiedSession('flag_rush'),
  });
  try {
    await started;
    const history = JSON.parse(values.get('strawberry_player_history_v2_flag_rush') ?? '[]') as { score: number }[];
    assert.deepEqual(history.map(({ score }) => score), [3]);
    assert.equal(values.has('public_v3_flag_game_rankings'), false);
  } finally {releaseRequest();}
  const saved = await saving;
  assert.equal(saved.publication, 'local');
  assert.equal(saved.reason, 'rejected');
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
});

for (const [description, override] of [
  ['wrong ID', { id: 'different-score-id' }],
  ['wrong name', { playerName: '別の名前' }],
  ['wrong score', { score: 99 }],
  ['wrong game mode', { gameType: 'flag_rush' }],
  ['wrong region', { islandRegion: 'kanto' }],
  ['unknown region', { islandRegion: 'shikokuu' }],
  ['missing region', { islandRegion: undefined }],
] as const) {
test(`a successful score response with ${description} remains unconfirmed and queued`, async () => {
  const service = await rankingServicePromise;
  const sentIds: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sentIds.push(String(body.submissionId));
    const valid = { id: body.submissionId, playerName: body.playerName, score: body.score, gameType: body.gameType,
      islandRegion: body.islandRegion, createdAt: new Date().toISOString() };
    return Response.json({ ...valid, ...override }, { status: 201 });
  };
  const result = await service.saveScoreForMode(GameMode.ISLAND, '本人', 3,
    { durationMs: 30_000, islandRegion: IslandRegion.SHIKOKU, gameSession: verifiedSession('island_rush', IslandRegion.SHIKOKU) });
  assert.equal(result.publication, 'pending');
  assert.equal(sentIds.length, 2);
  assert.ok(sentIds.every((id) => id === result.entry.id));
  const queue = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as { submissionId: string; islandRegion: string }[];
  assert.equal(queue.length, 1);
  assert.equal(queue[0].submissionId, result.entry.id);
  assert.equal(queue[0].islandRegion, 'shikoku');
  const history = JSON.parse(values.get('strawberry_player_history_v2_island_rush') ?? '[]') as { id: string }[];
  assert.deepEqual(history.map(({ id }) => id), [result.entry.id]);
});
}

for (const failedStore of ['queue', 'history', 'both'] as const) {
  test(`a retryable submission failure with unavailable ${failedStore} storage reports only what was retained`, async () => {
    const service = await rankingServicePromise;
    const originalSetItem = localStorage.setItem;
    const originalWarn = console.warn;
    console.warn = () => undefined;
    globalThis.fetch = async () => Response.json({ error: 'unavailable' }, {
      status: 503, headers: { 'retry-after': '0' },
    });
    localStorage.setItem = (key, value) => {
      if ((failedStore !== 'history' && key === 'strawberry_pending_scores_v1')
        || (failedStore !== 'queue' && key.startsWith('strawberry_player_history_'))) {
        throw new Error('score storage unavailable');
      }
      originalSetItem(key, value);
    };
    try {
      const saving = service.saveScoreForMode(GameMode.FLAG, '端末保存', 3, {
        durationMs: 30_000, gameSession: verifiedSession('flag_rush'),
      });
      if (failedStore === 'both') {
        await assert.rejects(saving, /public result is unconfirmed/);
      } else {
        const saved = await saving;
        if (failedStore === 'queue') {
          assert.equal(saved.publication, 'local');
          assert.equal(saved.reason, 'queue-unavailable-after-send');
          assert.equal(values.has('strawberry_player_history_v2_flag_rush'), true);
        } else {
          assert.equal(saved.publication, 'pending');
          assert.match(values.get('strawberry_pending_scores_v1') ?? '', new RegExp(saved.entry.id));
        }
      }
    } finally {
      localStorage.setItem = originalSetItem;
      console.warn = originalWarn;
    }
  });
}

for (const lateStatus of [201, 503] as const) {
  test(`an already sent score response (${lateStatus}) cannot recreate erased history or a pending submission`, async () => {
    const service = await rankingServicePromise;
    let markStarted!: () => void;
    let releasePost!: () => void;
    const started = new Promise<void>((resolve) => {markStarted = resolve;});
    const held = new Promise<void>((resolve) => {releasePost = resolve;});
    globalThis.fetch = async (_input, init) => {
      if (init?.method === 'DELETE') {return Response.json({ deleted: 0 });}
      markStarted();
      await held;
      if (lateStatus === 503) {
        return Response.json({ error: 'unavailable' }, { status: lateStatus, headers: { 'retry-after': '60' } });
      }
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: lateStatus });
    };
    const saving = service.saveScoreForMode(GameMode.FLAG, '削除前のスコア', 3, {
      durationMs: 30_000, gameSession: verifiedSession('flag_rush'),
    });
    try {
      await started;
      await service.deletePlayerRankingData();
    } finally {releasePost();}
    if (lateStatus === 503) {
      await assert.rejects(saving, /identity was cleared/);
    } else {
      await saving;
    }
    assert.equal(values.has('strawberry_pending_scores_v1'), false);
    assert.equal(values.has('strawberry_player_history_v2_flag_rush'), false);
    assert.equal(values.has('player_private_token_v1'), false);
  });
}

for (const [description, override] of [
  ['another game mode', { gameType: 'flag_rush', islandRegion: 'all' }],
  ['another island region', { islandRegion: 'kanto' }],
  ['an unknown region', { islandRegion: 'shikokuu' }],
  ['a missing regional scope', { islandRegion: undefined }],
] as const) {
test(`a leaderboard response containing ${description} cannot replace the requested regional cache`, async () => {
  const service = await rankingServicePromise;
  const key = 'public_v3_island_game_rankings_shikoku';
  const cached = [{ id: 'cached-shikoku', playerName: '保存済み', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true }];
  const response = { ...cached[0], id: 'incorrect-response', ...override };
  values.set(key, JSON.stringify(cached));
  globalThis.fetch = async () => Response.json([response]);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchRankingsForModeWithStatus(GameMode.ISLAND, RankingPeriod.ALL, IslandRegion.SHIKOKU);
    assert.equal(result.source, 'cache');
    assert.equal(result.stale, true);
    assert.deepEqual(result.entries.map(({ id }) => id), ['cached-shikoku']);
    assert.equal(values.get(key), JSON.stringify(cached));
  } finally {console.warn = originalWarn;}
});
}

test('a private history response for another mode cannot overwrite local history', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_island_rush';
  const cached = [{ id: 'local-island', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z' }];
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(cached));
  globalThis.fetch = async () => Response.json([{ ...cached[0], id: 'wrong-mode', gameType: 'flag_rush', islandRegion: 'all' }]);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchPlayerScoreHistory('island_rush');
    assert.equal(result.source, 'unavailable');
    assert.deepEqual(result.entries.map(({ id }) => id), ['local-island']);
    assert.equal(values.get(key), JSON.stringify(cached));
  } finally {console.warn = originalWarn;}
});

test('a private history response with duplicate IDs cannot overwrite local history', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_island_rush';
  const cached = [{ id: 'local-island', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z' }];
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(cached));
  globalThis.fetch = async () => Response.json([cached[0], { ...cached[0], score: 999 }]);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchPlayerScoreHistory('island_rush');
    assert.equal(result.source, 'unavailable');
    assert.deepEqual(result.entries.map(({ score }) => score), [7]);
    assert.equal(values.get(key), JSON.stringify(cached));
  } finally {console.warn = originalWarn;}
});

test('a private history response with a blank ID cannot overwrite local history', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_island_rush';
  const cached = [{ id: 'local-island', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z' }];
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(cached));
  globalThis.fetch = async () => Response.json([{ ...cached[0], id: ' ', score: 999 }]);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchPlayerScoreHistory('island_rush');
    assert.equal(result.source, 'unavailable');
    assert.deepEqual(result.entries.map(({ id }) => id), ['local-island']);
    assert.equal(values.get(key), JSON.stringify(cached));
  } finally {console.warn = originalWarn;}
});

test('a local history with a blank ID is reported without being overwritten', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerHistoryError } = await import('../src/services/rankingLocalStore');
  const key = 'strawberry_player_history_v2_island_rush';
  const raw = JSON.stringify([{ id: '', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z' }]);
  values.set(key, raw);
  await assert.rejects(service.fetchPlayerScoreHistory('island_rush'), InvalidPlayerHistoryError);
  assert.equal(values.get(key), raw);
});

test('a leaderboard response with duplicate IDs cannot replace the regional cache', async () => {
  const service = await rankingServicePromise;
  const key = 'public_v3_island_game_rankings_shikoku';
  const cached = [{ id: 'cached-shikoku', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true }];
  values.set(key, JSON.stringify(cached));
  globalThis.fetch = async () => Response.json([cached[0], { ...cached[0], score: 999 }]);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchRankingsForModeWithStatus(GameMode.ISLAND, RankingPeriod.ALL, IslandRegion.SHIKOKU);
    assert.equal(result.source, 'cache');
    assert.deepEqual(result.entries.map(({ score }) => score), [7]);
    assert.equal(values.get(key), JSON.stringify(cached));
  } finally {console.warn = originalWarn;}
});

test('a cached leaderboard with duplicate IDs is hidden without changing the stored data', async () => {
  const service = await rankingServicePromise;
  const key = 'public_v3_island_game_rankings_shikoku';
  const entry = { id: 'duplicate', playerName: '本人', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true };
  const raw = JSON.stringify([entry, { ...entry, score: 999 }]);
  values.set(key, raw);
  globalThis.fetch = async () => {throw new TypeError('offline');};
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchRankingsForModeWithStatus(GameMode.ISLAND, RankingPeriod.ALL, IslandRegion.SHIKOKU);
    assert.equal(result.source, 'cache');
    assert.deepEqual(result.entries, []);
    assert.equal(values.get(key), raw);
  } finally {console.warn = originalWarn;}
});

for (const [description, override] of [
  ['another game mode', { gameType: 'flag_rush', islandRegion: 'all' }],
  ['another island region', { islandRegion: 'kanto' }],
  ['an unknown region', { islandRegion: 'shikokuu' }],
  ['a missing regional scope', { islandRegion: undefined }],
] as const) {
test(`a cached regional leaderboard containing ${description} is not shown or overwritten`, async () => {
  const service = await rankingServicePromise;
  const key = 'public_v3_island_game_rankings_shikoku';
  const valid = { id: 'cached-valid', playerName: '四国', score: 7, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true };
  const raw = JSON.stringify([valid, { ...valid, ...override, id: 'wrong-scope' }]);
  values.set(key, raw);
  globalThis.fetch = async () => {throw new TypeError('offline');};
  const originalWarn = console.warn;
  console.warn = () => undefined;
  try {
    const result = await service.fetchRankingsForModeWithStatus(GameMode.ISLAND, RankingPeriod.ALL, IslandRegion.SHIKOKU);
    assert.equal(result.source, 'cache');
    assert.equal(result.stale, true);
    assert.deepEqual(result.entries, []);
    assert.equal(values.get(key), raw);
  } finally {console.warn = originalWarn;}
});
}

for (const [description, override] of [
  ['another mode', { gameType: 'flag_rush', islandRegion: 'all' }],
  ['an unknown region', { islandRegion: 'shikokuu' }],
  ['a null region', { islandRegion: null }],
] as const) {
test(`private local history containing ${description} is preserved and reported`, async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerHistoryError, loadLocalPlayerHistory } = await import('../src/services/rankingLocalStore');
  const key = 'strawberry_player_history_v2_island_rush';
  const valid = { id: 'private-entry', playerName: '本人', score: 3, gameType: 'island_rush',
    islandRegion: 'shikoku', createdAt: '2026-01-01T00:00:00.000Z' };
  const raw = JSON.stringify([{ ...valid, ...override }]);
  values.set(key, raw);
  await assert.rejects(loadLocalPlayerHistory('island_rush'), InvalidPlayerHistoryError);
  await assert.rejects(service.saveScoreForMode(GameMode.ISLAND, '本人', 1,
    { durationMs: 30_000, islandRegion: IslandRegion.SHIKOKU }), InvalidPlayerHistoryError);
  assert.equal(values.get(key), raw);
});
}

test('cached ranking results are explicitly marked stale after an API failure', async () => {
  const rankingService = await rankingServicePromise;
  values.set('public_v3_strawberry_game_rankings', JSON.stringify([{
    id: 'cached-score-0001',
    playerName: 'キャッシュ',
    score: 5,
    gameType: 'strawberry_rush',
    createdAt: '2026-07-21T00:00:00.000Z',
  }]));
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async () => { throw new TypeError('offline'); };

  const result = await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY)
    .finally(() => { console.warn = originalWarn; });

  assert.equal(result.source, 'cache');
  assert.equal(result.stale, true);
  assert.equal(result.entries[0].playerName, 'キャッシュ');
});

test('an all-time snapshot cannot stand in for a period leaderboard when the API is unavailable', async () => {
  const service = await rankingServicePromise;
  values.set('public_v3_strawberry_game_rankings', JSON.stringify([{
    id: 'recent-all-time-best', playerName: '保存済み', score: 10, gameType: 'strawberry_rush',
    islandRegion: IslandRegion.ALL, createdAt: new Date().toISOString(), publicRank: 19,
  }]));
  globalThis.fetch = async () => Response.json({ error: 'unavailable' }, { status: 403 });
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    for (const period of [RankingPeriod.DAILY, RankingPeriod.WEEKLY, RankingPeriod.MONTHLY]) {
      const result = await service.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY, period);
      assert.equal(result.stale, true);
      assert.deepEqual(result.entries, []);
    }
    const all = await service.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY, RankingPeriod.ALL);
    assert.equal(all.entries[0]?.publicRank, 19);
  } finally {console.warn = warn;}
});

test('an edge fallback stays marked stale and does not overwrite a more recent device snapshot', async () => {
  const service = await rankingServicePromise;
  const snapshot = [{ id: 'current-local', playerName: '保存済み', score: 5, gameType: 'strawberry_rush',
    createdAt: '2026-07-21T00:00:00.000Z' }];
  values.set('public_v3_strawberry_game_rankings', JSON.stringify(snapshot));
  globalThis.fetch = async () => Response.json([{ ...snapshot[0], id: 'edge-stale' }], { headers: { 'x-rankings-cache': 'stale' } });

  const result = await service.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
  assert.equal(result.stale, true);
  assert.equal(result.entries[0].id, 'edge-stale');
  assert.equal(values.get('public_v3_strawberry_game_rankings'), JSON.stringify(snapshot));
});

test('a long Retry-After is not shortened into an immediate repeat request', async () => {
  const service = await rankingServicePromise;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json({ error: 'rate limited' }, { status: 429, headers: { 'retry-after': '60' } });
  };
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.equal((await service.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY)).stale, true);
    assert.equal(requests, 1);
  } finally {console.warn = warn;}
});

test('cached rankings preserve same-name owners while coalescing current-player scores', async () => {
  const rankingService = await rankingServicePromise;
  values.set('public_v3_strawberry_game_rankings', JSON.stringify([
    {
      id: 'same-name-owner',
      playerName: '同じ名前',
      score: 12,
      gameType: 'strawberry_rush',
      islandRegion: IslandRegion.ALL,
      createdAt: '2026-07-21T00:00:00.000Z',
    },
    {
      id: 'current-player-old',
      playerName: '同じ名前',
      score: 4,
      gameType: 'strawberry_rush',
      islandRegion: IslandRegion.ALL,
      createdAt: '2026-07-21T00:01:00.000Z',
      isCurrentPlayer: true,
    },
    {
      id: 'current-player-best',
      playerName: '改名後',
      score: 8,
      gameType: 'strawberry_rush',
      islandRegion: IslandRegion.ALL,
      createdAt: '2026-07-21T00:02:00.000Z',
      isCurrentPlayer: true,
    },
  ]));
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async () => { throw new TypeError('offline'); };

  const result = await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY)
    .finally(() => { console.warn = originalWarn; });

  assert.deepEqual(result.entries.map(({ id }) => id), [
    'same-name-owner',
    'current-player-best',
  ]);
});

test('a successful empty leaderboard response removes stale cached rankings', async () => {
  const rankingService = await rankingServicePromise;
  values.set('public_v3_strawberry_game_rankings', JSON.stringify([{
    id: 'stale-remote-score',
    playerName: '移動済み',
    score: 99,
    gameType: 'strawberry_rush',
    islandRegion: IslandRegion.ALL,
    createdAt: '2026-07-20T00:00:00.000Z',
  }]));
  globalThis.fetch = async () => Response.json([]);

  const result = await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);

  assert.deepEqual(result.entries, []);
  assert.deepEqual(JSON.parse(values.get('public_v3_strawberry_game_rankings') ?? 'null'), []);
});

test('a leaderboard refresh excludes unposted scores and keeps the retry queue', async () => {
  const rankingService = await rankingServicePromise;
  const pendingEntry = {
    id: 'pending-score-id',
    playerName: '未送信',
    score: 4,
    gameType: 'strawberry_rush',
    islandRegion: IslandRegion.ALL,
    createdAt: '2026-07-22T00:00:00.000Z',
  };
  values.set('strawberry_game_rankings', JSON.stringify([
    pendingEntry,
    { ...pendingEntry, id: 'stale-score-id', playerName: '削除済み' },
  ]));
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: pendingEntry.id,
    playerName: pendingEntry.playerName,
    score: pendingEntry.score,
    gameType: pendingEntry.gameType,
    islandRegion: pendingEntry.islandRegion,
    durationMs: 30_000,
    createdAt: pendingEntry.createdAt,
  }]));
  globalThis.fetch = async () => Response.json([]);

  const result = await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
  const cached = JSON.parse(values.get('public_v3_strawberry_game_rankings') ?? 'null') as { id: string }[];

  assert.deepEqual(result.entries, []);
  assert.deepEqual(cached, []);
  assert.equal(JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]')[0]?.submissionId, pendingEntry.id);
});

test('private history survives an authoritative leaderboard refresh', async () => {
  const rankingService = await rankingServicePromise;
  let requestCount = 0;
  globalThis.fetch = async (_input, init) => {
    requestCount += 1;
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return Response.json({
        id: body.submissionId,
        playerName: body.playerName,
        score: body.score,
        gameType: body.gameType,
        islandRegion: body.islandRegion,
        createdAt: '2026-07-22T00:00:00.000Z',
      }, { status: 201 });
    }
    return Response.json([]);
  };

  const saved = await rankingService.saveScoreForMode(
    GameMode.STRAWBERRY,
    '履歴保持',
    3,
    { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') },
  );
  await rankingService.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  const history = await rankingService.fetchPlayerScoreHistory()
    .finally(() => { console.warn = originalWarn; });

  assert.ok(requestCount >= 2);
  assert.equal(history.source, 'unavailable');
  assert.equal(history.entries.some((entry) => entry.id === saved.entry.id), true);
});

test('device history keeps the newest 200 entries and removes the oldest at the limit', async () => {
  const { LOCAL_HISTORY_LIMIT, mergeIntoLocalPlayerHistory } = await import('../src/services/rankingLocalStore');
  const entries = Array.from({ length: LOCAL_HISTORY_LIMIT + 1 }, (_, index) => ({
    id: `history-${index}`, playerName: '履歴', score: index, gameType: 'strawberry_rush' as const,
    islandRegion: IslandRegion.ALL, createdAt: new Date(Date.UTC(2026, 0, 1) + index * 1_000).toISOString(),
  }));
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set(key, JSON.stringify(entries.slice(0, -1).reverse()));
  await mergeIntoLocalPlayerHistory('strawberry_rush', entries.slice(-1), 'new-score');
  const merged = JSON.parse(values.get(key) ?? '[]') as { id: string }[];
  assert.equal(merged.length, LOCAL_HISTORY_LIMIT);
  assert.equal(merged[0].id, `history-${LOCAL_HISTORY_LIMIT}`);
  assert.equal(merged.some(({ id }) => id === 'history-0'), false);
});

test('a new local score remains saved when older entries have future device timestamps', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  const entries = Array.from({ length: 200 }, (_, index) => ({
    id: `future-history-${index}`, playerName: '履歴', score: index, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: new Date(Date.UTC(2099, 0, 1) + index * 1_000).toISOString(),
  }));
  values.set(key, JSON.stringify(entries));
  const first = await service.saveScoreForMode(GameMode.STRAWBERRY, '時計ずれ', 1, { durationMs: 30_000 });
  const second = await service.saveScoreForMode(GameMode.STRAWBERRY, '時計ずれ', 2, { durationMs: 30_000 });
  const stored = JSON.parse(values.get(key) ?? '[]') as { id: string }[];
  assert.equal(stored.length, 200);
  assert.ok(stored.some(({ id }) => id === first.entry.id));
  assert.ok(stored.some(({ id }) => id === second.entry.id));
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  globalThis.fetch = async () => Response.json(Array.from({ length: 100 }, (_, index) => ({
    id: `remote-future-${index}`, playerName: '公開', score: index, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: new Date(Date.UTC(2100, 0, 1) + index * 1_000).toISOString(),
  })));
  const history = await service.fetchPlayerScoreHistory();
  const afterRefresh = JSON.parse(values.get(key) ?? '[]') as { id: string }[];
  assert.equal(afterRefresh.length, 200);
  assert.ok(afterRefresh.some(({ id }) => id === first.entry.id));
  assert.ok(afterRefresh.some(({ id }) => id === second.entry.id));
  assert.equal(history.entries.length, 300);
  assert.ok(history.entries.some(({ id }) => id === first.entry.id));
  assert.ok(history.entries.some(({ id }) => id === second.entry.id));
});

test('a published score reports when a full local history did not retain it', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(Array.from({ length: 200 }, (_, index) => ({
    id: `existing-${index}`, playerName: '履歴', score: index, gameType: 'strawberry_rush', islandRegion: 'all',
    createdAt: new Date(Date.UTC(2099, 0, 1) + index * 1_000).toISOString(),
  }))));
  const originalSet = localStorage.setItem;
  let failFirstWrite = true;
  localStorage.setItem = (name, value) => {
    if (name === key && failFirstWrite) {failFirstWrite = false; throw new Error('storage unavailable');}
    originalSet(name, value);
  };
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ id: body.submissionId, playerName: body.playerName, score: body.score,
      gameType: body.gameType, islandRegion: body.islandRegion, createdAt: new Date().toISOString() }, { status: 201 });
  };
  try {
    const result = await service.saveScoreForMode(GameMode.STRAWBERRY, '公開', 1,
      { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') });
    assert.equal(result.publication, 'published');
    if (result.publication !== 'published') {throw new Error('Expected a published score.');}
    assert.equal(result.localHistorySaved, false);
    assert.equal((JSON.parse(values.get(key) ?? '[]') as { id: string }[]).some(({ id }) => id === result.entry.id), false);
  } finally {localStorage.setItem = originalSet;}
});

test('refreshing online history preserves an existing over-limit device history', async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  const entries = Array.from({ length: 205 }, (_, index) => ({
    id: `existing-over-limit-${index}`, playerName: '履歴', score: index, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: new Date(Date.UTC(2026, 0, 1) + index * 1_000).toISOString(),
  }));
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(entries));
  globalThis.fetch = async () => Response.json([{ ...entries[0], id: 'remote-not-cached' }]);
  const result = await service.fetchPlayerScoreHistory();
  const stored = JSON.parse(values.get(key) ?? '[]') as { id: string }[];
  assert.deepEqual(stored.map(({ id }) => id), entries.map(({ id }) => id));
  assert.equal(result.entries.length, 206);
  const newScore = await service.saveScoreForMode(GameMode.STRAWBERRY, '新規', 1, { durationMs: 30_000 });
  const afterGame = JSON.parse(values.get(key) ?? '[]') as { id: string }[];
  assert.equal(afterGame.length, 206);
  assert.ok(afterGame.some(({ id }) => id === newScore.entry.id));
  assert.ok(entries.every(({ id }) => afterGame.some((entry) => entry.id === id)));
});

test('duplicate local history IDs are reported without overwriting either record', async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerHistoryError } = await import('../src/services/rankingLocalStore');
  const key = 'strawberry_player_history_v2_strawberry_rush';
  const entries = [1, 2].map((score) => ({ id: 'duplicate-id', playerName: '履歴', score,
    gameType: 'strawberry_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z' }));
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify(entries));
  globalThis.fetch = async () => Response.json([]);
  await assert.rejects(service.fetchPlayerScoreHistory(), InvalidPlayerHistoryError);
  await assert.rejects(service.saveScoreForMode(GameMode.STRAWBERRY, '新規', 1, { durationMs: 30_000 }), InvalidPlayerHistoryError);
  assert.equal(values.get(key), JSON.stringify(entries));
});

for (const failure of ['write', 'read'] as const) {
test(`remote history reports a ${failure} failure without hiding readable local scores`, async () => {
  const service = await rankingServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  const local = { id: 'local-only-score', playerName: '端末', score: 7, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z' };
  const remote = { ...local, id: 'remote-score', playerName: '公開', score: 12, createdAt: '2026-11-26T10:00:00.000Z' };
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  values.set(key, JSON.stringify([local]));
  globalThis.fetch = async () => Response.json([remote]);
  const originalGet = localStorage.getItem;
  const originalSet = localStorage.setItem;
  const originalWarn = console.warn;
  localStorage.getItem = (name) => {
    if (failure === 'read' && name === key) {throw new Error('storage unavailable');}
    return originalGet(name);
  };
  localStorage.setItem = (name, value) => {
    if (failure === 'write' && name === key) {throw new Error('storage unavailable');}
    originalSet(name, value);
  };
  console.warn = () => undefined;
  try {
    const result = await service.fetchPlayerScoreHistory();
    assert.equal(result.source, 'storage-unavailable');
    assert.deepEqual(result.entries.map(({ id }) => id), failure === 'write'
      ? ['remote-score', 'local-only-score'] : ['remote-score']);
    assert.equal(values.get(key), JSON.stringify([local]));
  } finally {
    localStorage.getItem = originalGet;
    localStorage.setItem = originalSet;
    console.warn = originalWarn;
  }
});
}

test('cached private history remains available after the player changes their display name', async () => {
  const rankingService = await rankingServicePromise;
  const saved = await rankingService.saveScoreForMode(
    GameMode.STRAWBERRY,
    '変更前',
    4,
    { durationMs: 30_000 },
  );
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async () => { throw new TypeError('offline'); };

  const history = await rankingService.fetchPlayerScoreHistory()
    .finally(() => { console.warn = originalWarn; });

  assert.equal(history.source, 'local');
  assert.equal(history.entries.some((entry) => entry.id === saved.entry.id), true);
  assert.equal(history.entries[0].playerName, '変更前');
});

test('a damaged identity keeps local history without claiming it came from the API', async () => {
  const service = await rankingServicePromise;
  const entry = { id: 'cached-private', playerName: '以前の名前', score: 7, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z' };
  values.set('player_private_token_v1', 'broken-identity');
  values.set('strawberry_player_history_v2_strawberry_rush', JSON.stringify([entry]));
  let requests = 0;
  globalThis.fetch = async () => {requests += 1; return Response.json([]);};
  const result = await service.fetchPlayerScoreHistory();
  assert.equal(result.source, 'invalid-identity');
  assert.deepEqual(result.entries.map(({ id }) => id), [entry.id]);
  assert.equal(requests, 0);
  assert.equal(values.get('player_private_token_v1'), 'broken-identity');
});

test('island rankings are requested, saved, and cached by region', async () => {
  const rankingService = await rankingServicePromise;
  const requests: string[] = [];
  let postedBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      postedBody = body;
      return Response.json({
        id: body.submissionId,
        playerName: body.playerName,
        score: body.score,
        gameType: body.gameType,
        islandRegion: body.islandRegion,
        createdAt: '2026-07-21T00:00:00.000Z',
      }, { status: 201 });
    }

    const region = new URL(url).searchParams.get('islandRegion') ?? IslandRegion.ALL;
    return Response.json([{
      id: `ranking-${region}`,
      playerName: `${region}選手`,
      score: region === IslandRegion.KYUSHU_NORTH ? 8 : 6,
      gameType: 'island_rush',
      islandRegion: region,
      createdAt: '2026-07-21T00:00:00.000Z',
    }]);
  };

  const kyushuNorth = await rankingService.fetchRankingsForModeWithStatus(
    GameMode.ISLAND,
    undefined,
    IslandRegion.KYUSHU_NORTH,
  );
  const kyushuSouth = await rankingService.fetchRankingsForModeWithStatus(
    GameMode.ISLAND,
    undefined,
    IslandRegion.KYUSHU_SOUTH,
  );
  await rankingService.saveScoreForMode(
    GameMode.ISLAND,
    '地域選手',
    5,
    {
      durationMs: 30_000,
      islandRegion: IslandRegion.KYUSHU_NORTH,
      gameSession: verifiedSession('island_rush', IslandRegion.KYUSHU_NORTH),
    },
  );

  assert.equal(kyushuNorth.entries[0].islandRegion, IslandRegion.KYUSHU_NORTH);
  assert.equal(kyushuSouth.entries[0].islandRegion, IslandRegion.KYUSHU_SOUTH);
  assert.match(requests[0], /islandRegion=kyushu_north/);
  assert.match(requests[1], /islandRegion=kyushu_south/);
  assert.equal(values.has('public_v3_island_game_rankings_kyushu_north'), true);
  assert.equal(values.has('public_v3_island_game_rankings_kyushu_south'), true);
  assert.equal(values.has('public_v3_island_game_rankings'), false);
  assert.equal(postedBody?.islandRegion, IslandRegion.KYUSHU_NORTH);
});


test('a full queue keeps all waiting scores and saves the new score only in local history', async () => {
  const rankingService = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const pending = Array.from({ length: 50 }, (_, index) => ({
    submissionId: `queued_submission_${String(index).padStart(4, '0')}`,
    playerName: '待機中',
    score: 1,
    gameType: 'strawberry_rush',
    durationMs: 30_000,
    createdAt: new Date(1_700_000_000_000 + index).toISOString(),
  }));
  values.set('strawberry_pending_scores_v1', JSON.stringify(pending));
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async () => { throw new TypeError('offline'); };

  const saved = await rankingService.saveScoreForMode(
    GameMode.STRAWBERRY,
    '新しいスコア',
    1,
    { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') },
  ).finally(() => { console.warn = originalWarn; });
  const retained = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as { submissionId: string }[];

  assert.equal(saved.publication, 'local');
  if (saved.publication !== 'local') {throw new Error('Expected a local score.');}
  assert.equal(saved.reason, 'queue-full');
  assert.equal(retained.length, 50);
  assert.deepEqual(retained.map(({ submissionId }) => submissionId), pending.map(({ submissionId }) => submissionId));
  assert.ok(JSON.parse(values.get('strawberry_player_history_v2_strawberry_rush') ?? '[]')
    .some(({ id }: { id: string }) => id === saved.entry.id));
});

for (const count of [50, 51]) {
test(`a ${count}-entry queue may replace an existing submission without losing other scores`, async () => {
  const { enqueuePendingScore, loadPendingScores } = await import('../src/services/rankingPendingQueue');
  const pending = Array.from({ length: count }, (_, index) => ({
    submissionId: `queued-replace-${index}`, playerName: '待機中', score: 1,
    gameType: 'strawberry_rush' as const, islandRegion: IslandRegion.ALL,
    durationMs: 30_000, createdAt: new Date(1_700_000_000_000 + index).toISOString(),
  }));
  values.set('strawberry_pending_scores_v1', JSON.stringify(pending));
  await enqueuePendingScore({ ...pending[0], score: 2 });
  const retained = await loadPendingScores();
  assert.equal(retained.length, count);
  assert.equal(retained.find(({ submissionId }) => submissionId === pending[0].submissionId)?.score, 2);
  assert.ok(pending.every(({ submissionId }) => retained.some((score) => score.submissionId === submissionId)));
});
}

test('private history and deletion use the local bearer token instead of a player name URL', async () => {
  const rankingService = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const requests: { url: string; method: string; authorization: string | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ url, method: init?.method ?? 'GET', authorization: headers.get('authorization') });
    if (init?.method === 'DELETE') {
      return Response.json({ deleted: 2 });
    }
    return Response.json([{
      id: 'private-history-1',
      playerName: '本人',
      score: 8,
      gameType: 'strawberry_rush',
      createdAt: '2026-07-21T00:00:00.000Z',
    }]);
  };

  const history = await rankingService.fetchPlayerScoreHistory();
  const deleted = await rankingService.deletePlayerRankingData();

  assert.equal(history.entries.length, 1);
  assert.equal(history.source, 'remote');
  assert.equal(deleted, 2);
  assert.match(requests[0].url, /\/players\/me\/history/);
  assert.doesNotMatch(requests[0].url, /URL/);
  assert.match(String(requests[0].authorization), /^Bearer [0-9a-f-]{36}$/i);
  assert.equal(requests[1].method, 'DELETE');
  assert.equal(requests[1].authorization, requests[0].authorization);
  assert.equal(values.has('player_private_token_v1'), false);
});

test('a history response that arrives after deletion cannot restore removed device data', async () => {
  const service = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  let finishRead!: (response: Response) => void;
  let readStarted!: () => void;
  const started = new Promise<void>((resolve) => {readStarted = resolve;});
  const delayed = new Promise<Response>((resolve) => {finishRead = resolve;});
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'DELETE') {return Response.json({ deleted: 1 });}
    readStarted();
    return delayed;
  };
  const reading = service.fetchPlayerScoreHistory();
  await started;
  await service.deletePlayerRankingData();
  finishRead(Response.json([{
    id: 'old-history', playerName: '削除済み', score: 2, gameType: 'strawberry_rush',
    createdAt: '2026-07-21T00:00:00.000Z',
  }]));
  assert.deepEqual((await reading).entries, []);
  assert.deepEqual(await service.fetchPlayerScoreHistory(), { entries: [], source: 'local' });
  assert.equal(values.has('strawberry_player_history_v2_strawberry_rush'), false);
});


test('online ranking opt-out keeps pending scores on the device without network access', async () => {
  const rankingService = await rankingServicePromise;
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'privacy_paused_score_0001',
    playerName: '端末のみ',
    score: 3,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: '2026-07-22T00:00:00.000Z',
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json([]);
  };

  const result = await rankingService.syncPendingScores({ onlineRankingsEnabled: false });

  assert.deepEqual(result, { synced: 0, pending: 1, discarded: 0 });
  assert.equal(requests, 0);
  assert.equal(JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]').length, 1);
});

test('disabling ranking participation can discard every unsent score explicitly', async () => {
  const rankingService = await rankingServicePromise;
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'privacy_discard_score_0001',
    playerName: '削除待ち',
    score: 3,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: '2026-07-22T00:00:00.000Z',
  }]));

  assert.equal(await rankingService.discardPendingRankingScores(), 1);
  assert.equal(values.has('strawberry_pending_scores_v1'), false);
});

test('discarding a legacy queue does not require rewriting it first', async () => {
  const service = await rankingServicePromise;
  values.set('strawberry_pending_scores_v1', JSON.stringify([{
    submissionId: 'legacy-before-discard', playerName: '旧キュー', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
    createdAt: new Date().toISOString(), playerToken: 'legacy-token',
  }]));
  const original = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === 'strawberry_pending_scores_v1') {throw new Error('storage full');}
    original(key, value);
  };
  try {
    assert.equal(await service.discardPendingRankingScores(), 1);
    assert.equal(values.has('strawberry_pending_scores_v1'), false);
  } finally {localStorage.setItem = original;}
});

test('an offline-only score fails clearly when its only durable storage is unavailable', async () => {
  const rankingService = await rankingServicePromise;
  const originalSetItem = localStorage.setItem;
  localStorage.setItem = () => {
    throw new Error('storage full');
  };
  try {
    await assert.rejects(
      rankingService.saveScoreForMode(
        GameMode.COLOR,
        '保存失敗',
        2,
        { durationMs: 30_000 },
      ),
      /storage full/,
    );
  } finally {
    localStorage.setItem = originalSetItem;
  }
});

test('a remotely accepted score succeeds even when its local cache cannot be written', async () => {
  const rankingService = await rankingServicePromise;
  values.set('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      id: body.submissionId,
      playerName: body.playerName,
      score: body.score,
      gameType: body.gameType,
      islandRegion: body.islandRegion,
      createdAt: '2026-07-22T00:00:00.000Z',
    }, { status: 201 });
  };
  const originalSetItem = localStorage.setItem;
  const originalWarn = console.warn;
  localStorage.setItem = (key, value) => {
    if (key.includes('rankings') || key.includes('history')) {
      throw new Error('cache unavailable');
    }
    originalSetItem(key, value);
  };
  console.warn = () => undefined;
  try {
    const result = await rankingService.saveScoreForMode(
      GameMode.STRAWBERRY,
      '送信成功',
      4,
      { durationMs: 30_000, gameSession: verifiedSession('strawberry_rush') },
    );
    assert.equal(result.publication, 'published');
  } finally {
    localStorage.setItem = originalSetItem;
    console.warn = originalWarn;
  }
});

test('concurrent local scores retain full private history and do not seed a public cache', async () => {
  const rankingService = await rankingServicePromise;

  await Promise.all([
    rankingService.saveScoreForMode(
      GameMode.COLOR,
      '同時1',
      1,
      { durationMs: 30_000 },
    ),
    rankingService.saveScoreForMode(
      GameMode.COLOR,
      '同時2',
      2,
      { durationMs: 30_000 },
    ),
  ]);

  const history = JSON.parse(values.get('strawberry_player_history_v2_color_rush') ?? '[]') as unknown[];
  assert.equal(values.has('public_v3_color_game_rankings'), false);
  assert.equal(history.length, 2);
});

test('an anonymous leaderboard cannot display or cache a response with an owner marker', async () => {
  const service = await rankingServicePromise;
  globalThis.fetch = async () => Response.json([{
    id: 'previous-player', playerName: '削除前の記録', score: 8, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: new Date().toISOString(), publicRank: 1, isCurrentPlayer: true,
  }]);
  const result = await service.fetchRankingsForModeWithStatus(GameMode.STRAWBERRY);
  assert.deepEqual(result.entries, []);
  assert.notEqual(result.source, 'remote');
  assert.ok(!values.has('public_v3_strawberry_game_rankings'));
});

test('old mixed snapshots are not public data and only known owned rows can recover history', async () => {
  const service = await rankingServicePromise;
  const legacy = { playerName: '同名', score: 5, gameType: 'color_rush', islandRegion: 'all',
    createdAt: '2026-07-22T00:00:00.000Z' };
  values.set('color_game_rankings', JSON.stringify([
    { ...legacy, id: 'owned-old', isCurrentPlayer: true },
    { ...legacy, id: 'not-owned' },
  ]));
  globalThis.fetch = async () => Response.json([]);
  const rankings = await service.fetchRankingsForModeWithStatus(GameMode.COLOR);
  const history = await service.fetchPlayerScoreHistory('color_rush');
  assert.deepEqual(rankings.entries, []);
  assert.deepEqual(history.entries.map(({ id }) => id), ['owned-old']);
});

for (const [description, raw] of [
  ['invalid JSON', '{'],
  ['non-array data', '{}'],
  ['an invalid owned score', JSON.stringify([{ id: 'old-owned', playerName: '本人', score: 'bad',
    gameType: 'color_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true }])],
  ['an ambiguous ownership marker', JSON.stringify([{ id: 'old-owned', playerName: '本人', score: 3,
    gameType: 'color_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: 'true' }])],
  ['a wrong owned game mode', JSON.stringify([{ id: 'old-owned', playerName: '本人', score: 3,
    gameType: 'flag_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true }])],
  ['conflicting owned IDs', JSON.stringify([1, 2].map((score) => ({ id: 'old-owned', playerName: '本人', score,
    gameType: 'color_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true })))],
] as const) {
test(`legacy history with ${description} is preserved rather than hidden by migration`, async () => {
  const service = await rankingServicePromise;
  const { InvalidPlayerHistoryError, loadLocalPlayerHistory } = await import('../src/services/rankingLocalStore');
  values.set('color_game_rankings', raw);
  await assert.rejects(loadLocalPlayerHistory('color_rush'), InvalidPlayerHistoryError);
  await assert.rejects(service.saveScoreForMode(GameMode.COLOR, '新規', 1, { durationMs: 30_000 }), InvalidPlayerHistoryError);
  assert.equal(values.get('color_game_rankings'), raw);
  assert.equal(values.has('strawberry_player_history_v2_color_rush'), false);
});
}

test('identical legacy owned records with the same ID are recovered once', async () => {
  const { loadLocalPlayerHistory } = await import('../src/services/rankingLocalStore');
  const entry = { id: 'same-old-score', playerName: '本人', score: 3, gameType: 'color_rush',
    islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true };
  values.set('color_game_rankings', JSON.stringify([{ ...entry, publicRank: 1 }, { ...entry, publicRank: 2 }]));
  assert.deepEqual((await loadLocalPlayerHistory('color_rush')).map(({ id }) => id), [entry.id]);
});

test('legacy owned histories above 200 records remain intact during migration', async () => {
  const service = await rankingServicePromise;
  const entries = Array.from({ length: 205 }, (_, index) => ({ id: `old-owned-${index}`, playerName: '本人', score: index,
    gameType: 'color_rush', islandRegion: 'all', createdAt: new Date(Date.UTC(2026, 0, 1) + index * 1_000).toISOString(),
    isCurrentPlayer: true }));
  const raw = JSON.stringify(entries);
  values.set('color_game_rankings', raw);
  const result = await service.saveScoreForMode(GameMode.COLOR, '新規', 1, { durationMs: 30_000 });
  const migrated = JSON.parse(values.get('strawberry_player_history_v2_color_rush') ?? '[]') as { id: string }[];
  assert.equal(values.get('color_game_rankings'), raw);
  assert.equal(migrated.length, 206);
  assert.ok(entries.every(({ id }) => migrated.some((entry) => entry.id === id)));
  assert.ok(migrated.some(({ id }) => id === result.entry.id));
});
