import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GameMode, IslandRegion } from '../src/types';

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
process.env.EXPO_PUBLIC_RANKINGS_API_URL = 'https://rankings.test';

const gameResultServicePromise = import('../src/services/gameResultService');

beforeEach(() => {
  values.clear();
});

const playerToken = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const gameSession = () => ({
  id: crypto.randomUUID(),
  gameType: 'strawberry_rush' as const,
  islandRegion: IslandRegion.ALL,
  startedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

test('ranking opt-out saves locally and returns an explicit result state', async () => {
  const { saveGameResult } = await gameResultServicePromise;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error('network must not be used');
  };

  const outcome = await saveGameResult({
    gameMode: GameMode.COLOR,
    islandRegion: IslandRegion.ALL,
    playerName: '端末プレイヤー',
    score: 2,
    durationMs: 30_000,
    gameSession: null,
    onlineRankingsEnabled: false,
  });

  assert.equal(requests, 0);
  assert.equal(outcome.publication, 'local');
  assert.match(outcome.notice, /オンラインランキングはオフ/);
  assert.equal(outcome.warning, null);
  assert.equal(outcome.entry.score, 2);
});

for (const retryAfter of ['0', '60']) {
  test(`opt-out after a sent score leaves publication unconfirmed (Retry-After: ${retryAfter})`, async () => {
    const { saveGameResult } = await gameResultServicePromise;
    const { updateSettings } = await import('../src/services/settingsService');
    values.set('player_private_token_v1', playerToken);
    let requests = 0;
    globalThis.fetch = async () => {
      requests++;
      await updateSettings({ onlineRankingsEnabled: false });
      return Response.json({}, { status: 503, headers: { 'retry-after': retryAfter } });
    };
    const outcome = await saveGameResult({
      gameMode: GameMode.STRAWBERRY, islandRegion: IslandRegion.ALL, playerName: '同期中',
      score: 5, durationMs: 30_000, gameSession: gameSession(), onlineRankingsEnabled: true,
    });
    assert.equal(requests, 1);
    assert.equal(outcome.publicationUnconfirmed, true);
    assert.match(outcome.warning ?? '', /公開の成否は未確認.*再送は行いません/);
    assert.equal(values.has('strawberry_pending_scores_v1'), false);
  });
}

test('a verified submission confirms the save without fetching the leaderboard', async () => {
  const { saveGameResult } = await gameResultServicePromise;
  values.set('player_private_token_v1', playerToken);
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push(`${init?.method} ${new URL(String(input)).pathname}`);
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${playerToken}`);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: 201 });
  };

  const outcome = await saveGameResult({
    gameMode: GameMode.STRAWBERRY,
    islandRegion: IslandRegion.ALL,
    playerName: 'オンライン',
    score: 5,
    durationMs: 30_000,
    gameSession: gameSession(),
    onlineRankingsEnabled: true,
  });

  assert.deepEqual(requests, ['POST /scores']);
  assert.equal(outcome.publication, 'published');
  assert.match(outcome.notice, /ランキングにスコアを保存/);
  assert.equal(outcome.warning, null);
});

test('a full queue preserves earlier scores and reports the new score is local only', async () => {
  const { saveGameResult } = await gameResultServicePromise;
  values.set('player_private_token_v1', playerToken);
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  values.set('strawberry_pending_scores_v1', JSON.stringify(Array.from({ length: 50 }, (_, index) => ({
    submissionId: `pending-${index}`,
    playerName: '保存待ち',
    score: 1,
    gameType: 'strawberry_rush',
    islandRegion: 'all',
    durationMs: 30_000,
    createdAt: new Date(Date.now() + index).toISOString(),
    gameSessionId: `session-${index}`,
    gameSessionExpiresAt: expiresAt,
  }))));
  globalThis.fetch = async () => Response.json(
    { error: 'temporarily unavailable' },
    { status: 503, headers: { 'retry-after': '0' } },
  );

  const outcome = await saveGameResult({
    gameMode: GameMode.STRAWBERRY,
    islandRegion: IslandRegion.ALL,
    playerName: '送信待ち',
    score: 3,
    durationMs: 30_000,
    gameSession: gameSession(),
    onlineRankingsEnabled: true,
  });

  assert.equal(outcome.publication, 'local');
  assert.equal(outcome.publicationUnconfirmed, true);
  assert.match(outcome.notice, /端末履歴に保存/);
  assert.match(outcome.warning ?? '', /保存待ちが50件の上限/);
  assert.match(outcome.warning ?? '', /公開の成否は未確認/);
  const retained = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as { submissionId: string }[];
  assert.equal(retained.length, 50);
  assert.equal(retained[0].submissionId, 'pending-0');
});

for (const publication of ['published', 'pending'] as const) {
test(`${publication} reports when the private device history could not be saved`, async () => {
  const { saveGameResult } = await gameResultServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set(key, '{');
  values.set('player_private_token_v1', playerToken);
  const originalWarn = console.warn;
  console.warn = () => undefined;
  globalThis.fetch = async (_input, init) => {
    if (publication === 'pending') {
      return Response.json({ error: 'offline' }, { status: 503, headers: { 'retry-after': '0' } });
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: 201 });
  };
  try {
    const outcome = await saveGameResult({
      gameMode: GameMode.STRAWBERRY, islandRegion: IslandRegion.ALL, playerName: 'テスト',
      score: 2, durationMs: 30_000, gameSession: gameSession(), onlineRankingsEnabled: true,
    });
    assert.equal(outcome.publication, publication);
    assert.match(outcome.warning ?? '', /端末のスコア履歴には保存できませんでした/);
    if (publication === 'pending') {assert.match(outcome.notice, /送信待ちとして一時保存/);}
    assert.equal(values.get(key), '{');
  } finally {console.warn = originalWarn;}
});
}

test('a successful history retry avoids a false storage warning', async () => {
  const { saveGameResult } = await gameResultServicePromise;
  const key = 'strawberry_player_history_v2_strawberry_rush';
  values.set('player_private_token_v1', playerToken);
  const original = localStorage.setItem;
  let failed = false;
  localStorage.setItem = (itemKey, value) => {
    if (itemKey === key && !failed) {failed = true; throw new Error('temporary storage failure');}
    original(itemKey, value);
  };
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ ...body, id: body.submissionId, createdAt: new Date().toISOString() }, { status: 201 });
  };
  try {
    const outcome = await saveGameResult({
      gameMode: GameMode.STRAWBERRY, islandRegion: IslandRegion.ALL, playerName: 'テスト',
      score: 2, durationMs: 30_000, gameSession: gameSession(), onlineRankingsEnabled: true,
    });
    assert.equal(outcome.publication, 'published');
    assert.equal(outcome.warning, null);
    assert.equal(JSON.parse(values.get(key) ?? '[]').length, 1);
  } finally {localStorage.setItem = original;}
});

test('a full queue and unavailable local history preserve waiting scores and report failure', async () => {
  const { saveGameResult } = await gameResultServicePromise;
  values.set('player_private_token_v1', playerToken);
  values.set('strawberry_player_history_v2_strawberry_rush', '{');
  values.set('strawberry_pending_scores_v1', JSON.stringify(Array.from({ length: 50 }, (_, index) => ({
    submissionId: `pending-warning-${index}`, playerName: '保存待ち', score: 1,
    gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
  }))));
  globalThis.fetch = async () => Response.json({ error: 'offline' }, { status: 503, headers: { 'retry-after': '0' } });
  await assert.rejects(saveGameResult({
    gameMode: GameMode.STRAWBERRY, islandRegion: IslandRegion.ALL, playerName: 'テスト',
    score: 2, durationMs: 30_000, gameSession: gameSession(), onlineRankingsEnabled: true,
  }), /public result is unconfirmed/);
  const retained = JSON.parse(values.get('strawberry_pending_scores_v1') ?? '[]') as { submissionId: string }[];
  assert.equal(retained.length, 50);
  assert.equal(retained[0].submissionId, 'pending-warning-0');
});
