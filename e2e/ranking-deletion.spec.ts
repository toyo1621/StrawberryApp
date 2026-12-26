import { expect, test } from '@playwright/test';
import { setupRankingFixture, startFlagRound, completeFlagRound, finishFlagRound, mockDeletedScores } from './rankingFixture';

test('an invalid deletion response reports uncertainty and keeps the player identity', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise invalid deletion response handling in WebKit.');
  await setupRankingFixture(page, 'published');
  await mockDeletedScores(page, -1);
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  await page.addInitScript((value) => {
    localStorage.setItem('player_private_token_v1', value);
    localStorage.setItem('player_name', '削除テスト');
  }, token);
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('一部のデータを削除できなかった可能性があります。通信と端末の保存状態を確認し、もう一度お試しください。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(token);
  expect(await page.evaluate(() => localStorage.getItem('player_name'))).toBe('削除テスト');
});

for (const failedKey of ['strawberry_pending_scores_v1', 'strawberry_player_blocks_v1'] as const) {
test(`deletion can be retried after ${failedKey} storage recovers`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise deletion recovery in WebKit.');
  await setupRankingFixture(page, 'published');
  await mockDeletedScores(page, 0);
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  await page.addInitScript(({ value, key }) => {
    localStorage.setItem('player_private_token_v1', value);
    localStorage.setItem('app_settings', JSON.stringify({ darkMode: false, hapticsEnabled: true, onlineRankingsEnabled: false }));
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{ submissionId: 'pending-deletion',
      playerName: '本人', score: 1, gameType: 'flag_rush', islandRegion: 'all', durationMs: 30_000,
      createdAt: '2026-01-01T00:00:00.000Z' }]));
    localStorage.setItem('strawberry_player_blocks_v1', JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111',
      rankingId: 'other-score', playerName: '対象', createdAt: '2026-01-01T00:00:00.000Z' }]));
    (window as unknown as { failRemoval: boolean }).failRemoval = true;
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (name) {
      if (name === key && (window as unknown as { failRemoval: boolean }).failRemoval) {throw new Error('Storage unavailable');}
      return original.call(this, name);
    };
  }, { value: token, key: failedKey });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('一部のデータを削除できなかった可能性があります。通信と端末の保存状態を確認し、もう一度お試しください。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(token);
  expect(await page.evaluate((key) => localStorage.getItem(key), failedKey)).not.toBeNull();
  await page.evaluate(() => {(window as unknown as { failRemoval: boolean }).failRemoval = false;});
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), failedKey)).toBeNull();
});
}

test('deletion in another tab clears an already displayed ranking when the first tab goes offline', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab leaderboard invalidation in WebKit.');
  const entry = { id: 'deleted-score', playerName: '削除前の記録', score: 8, gameType: 'strawberry_rush',
    islandRegion: 'all', createdAt: new Date().toISOString(), publicRank: 1, isCurrentPlayer: true };
  const first = await setupRankingFixture(page, 'published');
  first.entries.push(entry);
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');});
  const otherTab = await context.newPage();
  try {
    await page.goto('/');
    await expect(page.getByText('削除前の記録')).toBeVisible();
    const second = await setupRankingFixture(otherTab, 'published');
    second.entries.push(entry);
    await mockDeletedScores(otherTab, 1);
    await otherTab.goto('/');
    await expect(otherTab.getByText('削除前の記録')).toBeVisible();
    test.skip(!(await page.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    const lock = 'strawberry:ranking-storage:public_v3_strawberry_game_rankings';
    await page.evaluate((name) => new Promise<void>((acquired) => {
      void navigator.locks.request(name, async () => {
        const held = new Promise<void>((release) => {
          (window as unknown as { releaseRankingLock: () => void }).releaseRankingLock = release;
        });
        acquired();
        await held;
      });
    }), lock);
    await page.route('http://127.0.0.1:43999/rankings**', (route) => route.fulfill({
      status: 403, headers: { 'access-control-allow-origin': '*' }, json: { error: 'offline' },
    }));
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect.poll(() => page.evaluate(async (name) => (
      (await navigator.locks.query()).pending?.some((entry) => entry.name === name) ?? false
    ), lock)).toBe(true);
    await expect(page.getByText('削除前の記録')).toHaveCount(0);
    await expect(page.getByText('ランキングを読み込み中', { exact: true }).first()).toBeVisible();
    await page.evaluate(() => (window as unknown as { releaseRankingLock: () => void }).releaseRankingLock());
    await expect(otherTab.getByText('1件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await expect(page.getByText('削除前の記録')).toHaveCount(0);
    await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
  } finally {
    await page.evaluate(() => (window as unknown as { releaseRankingLock?: () => void }).releaseRankingLock?.());
    await otherTab.close();
  }
});

test('a game preparing in another tab does not restore a name after deletion', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab deletion in WebKit.');
  let releaseSession!: () => void;
  let markSessionStarted!: () => void;
  const heldSession = new Promise<void>((resolve) => {releaseSession = resolve;});
  const sessionStarted = new Promise<void>((resolve) => {markSessionStarted = resolve;});
  await setupRankingFixture(page, 'published', { beforeGameSession: async () => {markSessionStarted(); await heldSession;} });
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'published');
    await mockDeletedScores(otherTab, 0);
    await page.goto('/');
    await page.getByRole('button', { name: '国旗モードを選択' }).click();
    await page.getByLabel('プレイヤー名').fill('Start QA');
    await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
    await sessionStarted;
    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    releaseSession();
    await expect(page.getByText('プレイヤーデータが削除されたため、ゲームを開始しませんでした。')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'プレイヤー名' })).toHaveValue('');
    expect(await page.evaluate(() => localStorage.getItem('player_name'))).toBeNull();
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toHaveCount(0);
  } finally {releaseSession(); await otherTab.close();}
});

test('a game remains playable when its data revision is corrupt, without saving a score', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise fail-closed storage in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.addInitScript(() => localStorage.setItem('strawberry_player_data_revision_v1', 'invalid'));
  await finishFlagRound(page);
  await expect(page.getByText('端末の保存状態を確認できなかったため、スコアは保存しませんでした。')).toBeVisible();
  expect(state.sessions).toBe(0);
  expect(state.posts).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBeNull();
});

for (const scenario of ['offline', 'published'] as const) {
test(`an in-progress ${scenario} game cannot recreate data deleted in another tab`, async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab deletion in WebKit.');
  const state = await setupRankingFixture(page, scenario);
  await startFlagRound(page);
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'offline');
    await mockDeletedScores(otherTab, 0);
    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await completeFlagRound(page);
    await expect(page.getByText('プレイヤーデータ削除前に始まったゲームのスコアは保存しませんでした。')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBeNull();
    expect(state.posts).toBe(0);
    await page.getByRole('button', { name: 'ホームに戻る' }).click();
    await expect(page.getByLabel('プレイヤー名')).toHaveValue('');
  } finally {await otherTab.close();}
});
}

test('a queued score read before another tab deletes data does not create a new identity or post', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab deletion in WebKit.');
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'published');
    await mockDeletedScores(otherTab, 0);
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    const state = await setupRankingFixture(page, 'published');
    await page.addInitScript(() => {
      localStorage.setItem('player_name', 'Sync QA');
      localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
      localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
        submissionId: 'pending-before-other-tab-delete', playerName: 'Sync QA', score: 1,
        gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
        createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      }]));
      // WebKit does not accept an own-property override on the lock manager instance.
      const manager = Object.getPrototypeOf(navigator.locks) as { request: (name: string, callback: (lock: unknown) => unknown) => Promise<unknown> };
      const original = manager.request;
      let queueReads = 0;
      manager.request = async function (this: LockManager, name, callback) {
        const result = await original.call(this, name, callback);
        if (name === 'strawberry_pending_scores_v1') {
          queueReads += 1;
          if (queueReads === 1) {
            await new Promise<void>((release) => {
              (window as unknown as { releaseQueueSnapshot: () => void }).releaseQueueSnapshot = release;
            });
          } else {
            (window as unknown as { queueRechecked: boolean }).queueRechecked = true;
          }
        }
        return result;
      };
    });
    await page.bringToFront();
    await page.goto('/');
    await page.waitForFunction(() => typeof (window as unknown as { releaseQueueSnapshot?: unknown }).releaseQueueSnapshot === 'function');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await page.evaluate(() => (window as unknown as { releaseQueueSnapshot: () => void }).releaseQueueSnapshot());
    await page.waitForFunction(() => (window as unknown as { queueRechecked?: boolean }).queueRechecked === true);
    expect(state.posts).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
  } finally {
    await page.evaluate(() => (window as unknown as { releaseQueueSnapshot?: () => void }).releaseQueueSnapshot?.()).catch(() => undefined);
    await otherTab.close();
  }
});

test('deletion waits for an already-sending score in another tab', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab deletion in WebKit.');
  await setupRankingFixture(page, 'published');
  let releaseScore!: () => void;
  let markScoreStarted!: () => void;
  const heldScore = new Promise<void>((resolve) => {releaseScore = resolve;});
  const scoreStarted = new Promise<void>((resolve) => {markScoreStarted = resolve;});
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    markScoreStarted();
    await heldScore;
    const score = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 201, headers, json: { ...score, id: score.submissionId,
      createdAt: new Date().toISOString(), isCurrentPlayer: true } });
  });
  await startFlagRound(page);
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'published');
    let deletions = 0;
    await mockDeletedScores(otherTab, 1, () => {deletions += 1;});
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    await completeFlagRound(page);
    await scoreStarted;
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect.poll(() => otherTab.evaluate(async () => (
      (await navigator.locks.query()).pending?.some(({ name }) => name === 'strawberry:player-data-revision-v1') ?? false
    ))).toBe(true);
    expect(deletions).toBe(0);
    releaseScore();
    await expect(otherTab.getByText('1件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    expect(deletions).toBe(1);
    expect(await otherTab.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBeNull();
    expect(await otherTab.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  } finally {releaseScore(); await otherTab.close();}
});

test('a delayed private history cannot restore data deleted in another tab', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab deletion in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {
    localStorage.setItem('player_name', 'History QA');
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  });
  let releaseHistory!: () => void;
  const heldHistory = new Promise<void>((resolve) => {releaseHistory = resolve;});
  await page.route('http://127.0.0.1:43999/players/me/history?*', async (route) => {
    if (route.request().method() !== 'GET') {await route.fallback(); return;}
    await heldHistory;
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [{
      id: 'old-history', playerName: 'History QA', score: 9, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-11-25T00:00:00Z',
    }] });
  });
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'published');
    await mockDeletedScores(otherTab, 1);
    await page.goto('/');
    const historyRequested = page.waitForRequest((request) => request.method() === 'GET'
      && request.url().includes('/players/me/history?gameType=strawberry_rush'));
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
    await historyRequested;

    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('1件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    const response = page.waitForResponse((entry) => entry.url().includes('/players/me/history?gameType=strawberry_rush'));
    releaseHistory();
    await response;
    await expect(page.getByRole('textbox', { name: 'プレイヤー名' })).toHaveValue('');
    await expect(page.getByLabel(/^9個、/)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_strawberry_rush'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  } finally {releaseHistory(); await otherTab.close();}
});
