import { expect, test, type Page } from '@playwright/test';
import { setupRankingFixture, startFlagRound, completeFlagRound, finishFlagRound } from './rankingFixture';

test('a queue cleanup failure is reported and a later retry confirms the same score once', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise pending queue recovery in WebKit.');
  await setupRankingFixture(page, 'published');
  const ids: string[] = [];
  const accepted = new Map<string, Record<string, unknown>>();
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    const id = String(payload.submissionId);
    ids.push(id);
    const entry = accepted.get(id) ?? { id, playerName: payload.playerName, score: payload.score,
      gameType: payload.gameType, islandRegion: payload.islandRegion, createdAt: new Date().toISOString() };
    const status = accepted.has(id) ? 200 : 201;
    accepted.set(id, entry);
    await route.fulfill({ status, headers, json: entry });
  });
  await page.addInitScript(() => {
    const queueKey = 'strawberry_pending_scores_v1';
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem(queueKey, JSON.stringify([{ submissionId: 'queued-score-cleanup-test', playerName: '同期', score: 1,
      gameType: 'color_rush', islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString() }]));
    (window as unknown as { allowQueueWrites: boolean }).allowQueueWrites = false;
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === queueKey && !(window as unknown as { allowQueueWrites: boolean }).allowQueueWrites) {
        throw new DOMException('Storage unavailable', 'QuotaExceededError');
      }
      return originalSetItem.call(this, name, value);
    };
  });
  await page.goto('/');
  const warning = page.getByText('保存待ちの同期状況を確認できません。通信と端末の保存状態を確認してください。');
  await expect(warning).toBeVisible({ timeout: 5_000 });
  expect(ids).toEqual(['queued-score-cleanup-test']);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]'))).toHaveLength(1);
  await page.evaluate(() => {
    (window as unknown as { allowQueueWrites: boolean }).allowQueueWrites = true;
    window.dispatchEvent(new Event('online'));
  });
  await expect(page.getByText('1件の保存待ちスコアをランキングへ同期しました。')).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(ids).toEqual(['queued-score-cleanup-test', 'queued-score-cleanup-test']);
  expect(accepted.size).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]'))).toHaveLength(0);
});

for (const damagedHistory of [false, true]) {
test(`a full queue preserves waiting scores when local history is ${damagedHistory ? 'damaged' : 'available'}`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise a full pending queue in WebKit.');
  await setupRankingFixture(page, 'pending');
  await startFlagRound(page);
  await page.evaluate((damaged) => {
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify(Array.from({ length: 50 }, (_, index) => ({
      submissionId: `existing-pending-${index}`, playerName: '待機', score: 1, gameType: 'flag_rush', islandRegion: 'all',
      durationMs: 30_000, createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    }))));
    if (damaged) {localStorage.setItem('strawberry_player_history_v2_flag_rush', '{');}
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, damagedHistory);
  await completeFlagRound(page);
  await page.clock.runFor(3_000);
  if (damagedHistory) {
    await expect(page.getByText('端末に保存できず、公開の成否も確認できませんでした。')).toBeVisible();
    await expect(page.getByText('公開順位を確認できません', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBe('{');
  } else {
    await expect(page.getByText('公開の成否は未確認', { exact: true })).toBeVisible();
    await expect(page.getByText(/保存待ちが50件の上限に達したため/)).toBeVisible();
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush')))!)).toHaveLength(1);
  }
  const retained = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]')) as { submissionId: string }[];
  expect(retained.map(({ submissionId }) => submissionId)).toEqual(Array.from({ length: 50 }, (_, index) => `existing-pending-${index}`));
});
}

test('history warns about storage failure while preserving readable local and remote scores', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise history storage failure in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.route('http://127.0.0.1:43999/players/me/history**', async (route) => {
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [{
      id: 'remote-history', playerName: '公開', score: 12, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-11-26T10:00:00.000Z',
    }] });
  });
  await page.addInitScript(() => {
    const key = 'strawberry_player_history_v2_strawberry_rush';
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem(key, JSON.stringify([{ id: 'local-history', playerName: '端末', score: 7,
      gameType: 'strawberry_rush', islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z' }]));
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {throw new DOMException('Storage unavailable', 'QuotaExceededError');}
      return originalSetItem.call(this, name, value);
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  await expect(page.getByText('端末の履歴を更新できません。一部の記録を表示できない可能性があります。')).toBeVisible();
  await expect(page.getByLabel(/^7個、/)).toBeVisible();
  await expect(page.getByLabel(/^12個、/)).toBeVisible();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_strawberry_rush')))!))
    .toEqual([expect.objectContaining({ id: 'local-history' })]);
});

test('a damaged identity is preserved while the game remains playable offline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged identity handling in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'broken-identity');});
  await finishFlagRound(page);
  await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
  await expect(page.getByText('公開ランキングに参加せず開始したため、スコアは端末履歴だけに保存しました。')).toBeVisible();
  await expect(page.getByText('公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。')).toBeVisible();
  expect(state.sessions).toBe(0);
  expect(state.posts).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe('broken-identity');
});

test('a damaged identity is reported even when the game ends with zero points', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the zero-score result in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'broken-identity');});
  await startFlagRound(page);
  await page.clock.fastForward(32_500);
  await expect(page.getByText('ランキング未送信', { exact: true })).toBeVisible();
  await expect(page.getByText('公開順位を確認できません', { exact: true })).toHaveCount(0);
  await expect(page.getByText('0点のためランキングには送信されませんでした。')).toBeVisible();
  await expect(page.getByText('公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。')).toBeVisible();
  expect(state.posts).toBe(0);
});

test('a zero-score game is clearly marked as not submitted', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the zero-score result in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await startFlagRound(page);
  await page.clock.fastForward(32_500);
  await expect(page.getByText('ランキング未送信', { exact: true })).toBeVisible();
  await expect(page.getByText('0点のためランキングには送信されませんでした。')).toBeVisible();
  await expect(page.getByText('公開順位を確認できません', { exact: true })).toHaveCount(0);
  expect(state.posts).toBe(0);
});

for (const identity of ['damaged', 'missing'] as const) {
test(`a ${identity} identity with pending scores is reported without replacing or discarding them`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise pending score recovery in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.addInitScript((identityState) => {
    if (identityState === 'damaged') {localStorage.setItem('player_private_token_v1', 'broken-identity');}
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'queued-damaged-identity', playerName: '保存待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }]));
  }, identity);
  await page.goto('/');
  await expect(page.getByText('公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。')).toBeVisible();
  expect(state.posts).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]').length)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(identity === 'damaged' ? 'broken-identity' : null);
  await page.getByLabel('プレイヤー名').fill('保存待ち');
  await page.getByRole('button', { name: '国旗モードを選択' }).click();
  await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
  await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeEnabled();
  expect(state.sessions).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(identity === 'damaged' ? 'broken-identity' : null);
});
}

for (const identity of ['missing', 'different'] as const) {
test(`a legacy queue with a ${identity} identity is preserved during synchronization and deletion`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise legacy identity recovery in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  let deletions = 0;
  page.on('request', (request) => {if (request.method() === 'DELETE') {deletions += 1;}});
  const stored = JSON.stringify([{
    submissionId: 'legacy-owner', playerName: '保存待ち', score: 1, gameType: 'strawberry_rush',
    islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
    gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    playerToken: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  }]);
  await page.addInitScript(({ identityState, queue }) => {
    if (identityState === 'different') {localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');}
    localStorage.setItem('strawberry_pending_scores_v1', queue);
  }, { identityState: identity, queue: stored });
  await page.goto('/');
  await expect(page.getByText('公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。')).toBeVisible();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('公開記録の認証情報を読み取れないため、データを削除できません。運営にお問い合わせください。')).toBeVisible();
  expect(state.posts).toBe(0);
  expect(deletions).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBe(stored);
});
}

for (const scenario of ['accepted', 'expired', 'expired-code'] as const) {
test(`an expired queued score shows the server reconciliation result: ${scenario}`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise session expiry reconciliation in WebKit.');
  await setupRankingFixture(page, 'published');
  let posts = 0;
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    posts += 1;
    if (scenario === 'expired') {await route.fulfill({ status: 409, headers, json: { error: 'Game session has expired.' } }); return;}
    if (scenario === 'expired-code') {
      await route.fulfill({ status: 409, headers, json: { error: '期限切れです。', code: 'GAME_SESSION_EXPIRED' } });
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 200, headers, json: { ...body, id: body.submissionId, createdAt: new Date().toISOString() } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'expired-e2e-score', playerName: '再確認', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date(Date.now() - 120_000).toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    }]));
  });
  await page.goto('/');
  await expect(page.getByText(scenario === 'accepted' ? '1件の保存待ちスコアをランキングへ同期しました。'
    : '1件を送信待ちから除外しました。端末履歴を確認してください。')).toBeVisible();
  expect(posts).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]'))).toEqual([]);
});
}

for (const status of [400, 403, 409]) {
test(`a pending score blocked by HTTP ${status} is retained until synchronization recovers`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise blocked synchronization recovery in WebKit.');
  await page.clock.install();
  await setupRankingFixture(page, 'published');
  let posts = 0;
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    posts += 1;
    if (posts === 1) {await route.fulfill({ status, headers, json: { error: 'unavailable' } }); return;}
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 200, headers, json: { ...body, id: body.submissionId, createdAt: new Date().toISOString() } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'blocked-e2e-score', playerName: '同期待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    }]));
  });
  await page.goto('/');
  const warning = page.getByText('公開ランキングに送信できない状態です。送信待ちは保持しています。時間をおいて再度お試しください。');
  await expect(warning).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]').length)).toBe(1);
  await page.clock.fastForward(31_000);
  await expect(page.getByText('1件の保存待ちスコアをランキングへ同期しました。')).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(posts).toBe(2);
});
}

test('discarding a blocked pending score clears its warning after opting out', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise blocked queue opt-out in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    await route.fulfill({ status: 403, headers, json: { error: 'unavailable' } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'blocked-opt-out', playerName: '同期待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    }]));
  });
  await page.goto('/');
  const warning = page.getByText('公開ランキングに送信できない状態です。送信待ちは保持しています。時間をおいて再度お試しください。');
  await expect(warning).toBeVisible();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await page.getByLabel('オンラインランキングへ参加').click();
  await expect(page.getByLabel('オンラインランキングへ参加')).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await expect(warning).toHaveCount(0);
});

for (const outcome of ['success', 'failure'] as const) {
test(`another tab clears a blocked queue: ${outcome}`, async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab queue status in WebKit.');
  const setup = async (tab: Page) => {
    await setupRankingFixture(tab, 'published');
    await tab.route('http://127.0.0.1:43999/scores', async (route) => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'POST,OPTIONS' };
      if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
      await route.fulfill({ status: 403, headers, json: { error: 'unavailable' } });
    });
  };
  await setup(page);
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'blocked-other-tab', playerName: '同期待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    }]));
  });
  await page.goto('/');
  const warning = page.getByText('公開ランキングに送信できない状態です。送信待ちは保持しています。時間をおいて再度お試しください。');
  await expect(warning).toBeVisible();
  const other = await context.newPage();
  try {
    await setup(other);
    await other.goto('/');
    if (outcome === 'failure') {
      await other.evaluate(() => {
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
          if (key === 'strawberry_pending_scores_v1') {throw new Error('Simulated storage failure');}
          return remove.call(this, key);
        };
      });
    }
    await other.getByRole('button', { name: 'マイページを開く' }).click();
    await other.getByRole('button', { name: '設定を開く' }).click();
    await other.getByLabel('オンラインランキングへ参加').click();
    if (outcome === 'failure') {
      await expect(other.getByText('設定はオフにしましたが、送信待ちを解除できませんでした。')).toBeVisible();
      await expect(warning).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).not.toBeNull();
    } else {
      await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
      await expect(warning).toHaveCount(0);
    }
  } finally {await other.close();}
});
}

test('pending sync respects the server retry delay in the same tab', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the retry delay in WebKit.');
  await page.clock.install();
  await setupRankingFixture(page, 'published');
  let posts = 0;
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS', 'access-control-expose-headers': 'retry-after' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    posts += 1;
    if (posts === 1) {
      await route.fulfill({ status: 429, headers: { ...headers, 'retry-after': '60' }, json: { error: 'limited' } });
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 200, headers, json: { ...body, id: body.submissionId, createdAt: new Date().toISOString() } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'retry-delay-e2e-score', playerName: '同期待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    }]));
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_pending_retry_after_v1'))).not.toBeNull();
  expect(posts).toBe(1);
  await page.clock.fastForward(31_000);
  expect(posts).toBe(1);
  await page.clock.fastForward(60_000);
  await expect(page.getByText('1件の保存待ちスコアをランキングへ同期しました。')).toBeVisible();
  expect(posts).toBe(2);
});

test('pending retry delay survives reload and prevents another tab from retrying early', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise shared retry timing in WebKit.');
  const start = new Date('2026-11-26T00:00:00.000Z');
  const deadline = start.getTime() + 60_000;
  await context.clock.setFixedTime(start);
  let posts = 0;
  const setup = async (tab: Page) => {
    await setupRankingFixture(tab, 'published');
    await tab.route('http://127.0.0.1:43999/scores', async (route) => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'POST,OPTIONS', 'access-control-expose-headers': 'retry-after' };
      if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
      posts += 1;
      if (posts === 1) {
        await route.fulfill({ status: 429, headers: { ...headers, 'retry-after': '60' }, json: { error: 'limited' } });
        return;
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 200, headers, json: { ...body, id: body.submissionId, createdAt: new Date().toISOString() } });
    });
  };
  await setup(page);
  // The app starts syncing on mount; seeding a live page could consume the first 429 before reload.
  await page.goto('/__strawberry_preview_health');
  expect(await page.evaluate(() => Boolean(navigator.locks))).toBe(true);
  await page.evaluate(() => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'retry-shared-e2e-score', playerName: '同期待ち', score: 1, gameType: 'strawberry_rush',
      islandRegion: 'all', durationMs: 30_000, createdAt: new Date().toISOString(),
      gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', gameSessionExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    }]));
  });
  const retryDeadline = (tab: Page) => tab.evaluate(() => localStorage.getItem('strawberry_pending_retry_after_v1'));
  const limited = page.waitForResponse(response => response.url().endsWith('/scores') && response.status() === 429);
  await page.goto('/');
  await limited;
  await expect.poll(() => retryDeadline(page)).toBe(String(deadline));
  expect(posts).toBe(1);
  await page.reload();
  await expect(page.getByLabel('プレイヤー名')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(await retryDeadline(page)).toBe(String(deadline));
  expect(posts).toBe(1);
  await page.close();
  const other = await context.newPage();
  try {
    await setup(other);
    await context.clock.setFixedTime(new Date(deadline - 1));
    await other.goto('/');
    await expect(other.getByLabel('プレイヤー名')).toBeVisible();
    await other.evaluate(() => window.dispatchEvent(new Event('online')));
    expect(await retryDeadline(other)).toBe(String(deadline));
    expect(posts).toBe(1);
    await context.clock.setFixedTime(new Date(deadline));
    await other.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(other.getByText('1件の保存待ちスコアをランキングへ同期しました。')).toBeVisible();
    expect(posts).toBe(2);
    expect(await other.evaluate(() => localStorage.getItem('strawberry_pending_retry_after_v1'))).toBeNull();
  } finally {await other.close();}
});
