import { expect, test } from '@playwright/test';
import { setupRankingFixture, startFlagRound, completeFlagRound } from './rankingFixture';

test('turning off online ranking in another tab keeps an in-progress and the next game private', async ({ page, context }) => {
  const game = await setupRankingFixture(page, 'published');
  await startFlagRound(page);
  const preferences = await context.newPage();
  try {
    await setupRankingFixture(preferences, 'published');
    await preferences.goto('/');
    await preferences.getByRole('button', { name: 'マイページを開く' }).click();
    await preferences.getByRole('button', { name: '設定を開く' }).click();
    const toggle = preferences.getByLabel('オンラインランキングへ参加');
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();

    await completeFlagRound(page);
    await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
    expect(game.posts).toBe(0);
    await page.getByRole('button', { name: 'ホームに戻る' }).click();
    await expect(page.getByText('オンラインランキングはオフです。スコアはこの端末だけに保存されます。')).toBeVisible();
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: '国旗モードを選択' }).click();
    await page.getByRole('button', { name: '国旗モードのスコア履歴を表示' }).click();
    await expect(page.getByLabel(/^1問、/)).toBeVisible();
    await page.getByRole('button', { name: 'ホームに戻る' }).click();
    await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toBeVisible();
    expect(game.sessions).toBe(1);
  } finally {await preferences.close();}
});

test('opt-out in another tab after dispatch never labels an uncertain score private', async ({ page, context }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => {release = resolve;});
  const game = await setupRankingFixture(page, 'pending', { beforeScore: () => held });
  await startFlagRound(page);
  const preferences = await context.newPage();
  try {
    await setupRankingFixture(preferences, 'published');
    await preferences.goto('/');
    await preferences.getByRole('button', { name: 'マイページを開く' }).click();
    await preferences.getByRole('button', { name: '設定を開く' }).click();
    const toggle = preferences.getByLabel('オンラインランキングへ参加');
    await expect(toggle).toBeChecked();
    await completeFlagRound(page);
    await expect.poll(() => game.posts).toBe(1);
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    release();
    await expect(page.getByText('公開の成否は未確認', { exact: true })).toBeVisible();
    await expect(page.getByText(/再送は行いません/)).toBeVisible();
    await expect(page.getByText('端末履歴のみ', { exact: true })).toHaveCount(0);
    await page.clock.fastForward(31_000);
    expect(game.posts).toBe(1);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]'))).toEqual([]);
  } finally {
    release();
    await preferences.close();
  }
});

test('reenabling rankings cannot restore scores whose opt-out cleanup failed', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'compact-mobile-chromium', 'Exercise storage failure on desktop Chromium and WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await page.evaluate(() => {
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'pending-cleanup-failure', playerName: 'Sync QA', score: 1,
      gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
      createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }]));
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === 'strawberry_pending_scores_v1' && (window as unknown as { failQueueRemoval: boolean }).failQueueRemoval) {
        throw new Error('Simulated storage failure');
      }
      return original.call(this, key);
    };
    (window as unknown as { failQueueRemoval: boolean }).failQueueRemoval = true;
  });
  const toggle = page.getByLabel('オンラインランキングへ参加');
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText('設定はオフにしましたが、送信待ちを解除できませんでした。')).toBeVisible();
  await toggle.click();
  await expect(page.getByText('送信待ちを解除できなかったため、オンラインランキングを再開できませんでした。')).toBeVisible();
  await expect(toggle).not.toBeChecked();
  expect(state.posts).toBe(0);
  await page.evaluate(() => {(window as unknown as { failQueueRemoval: boolean }).failQueueRemoval = false;});
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
  expect(state.posts).toBe(0);
});

test('an opted-out queued score stays discarded after rankings are reenabled in another tab', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab opt-out in WebKit.');
  const preferences = await context.newPage();
  try {
    await setupRankingFixture(preferences, 'published');
    await preferences.goto('/');
    test.skip(!(await preferences.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    await preferences.getByRole('button', { name: 'マイページを開く' }).click();
    await preferences.getByRole('button', { name: '設定を開く' }).click();
    const state = await setupRankingFixture(page, 'published');
    await page.addInitScript(() => {
      localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
      localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
        submissionId: 'pending-before-opt-out', playerName: 'Sync QA', score: 1,
        gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
        createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      }]));
      const manager = Object.getPrototypeOf(navigator.locks) as { request: (name: string, callback: (lock: unknown) => unknown) => Promise<unknown> };
      const original = manager.request;
      let activeRevision: { readQueue: boolean; paused: boolean } | null = null;
      manager.request = async function (this: LockManager, name, callback) {
        if (name === 'strawberry:player-data-revision-v1') {
          return original.call(this, name, async (lock) => {
            const revision = { readQueue: false, paused: false };
            activeRevision = revision;
            try {return await callback(lock);} finally {
              activeRevision = null;
              if (revision.paused) {(window as unknown as { syncStepFinished: boolean }).syncStepFinished = true;}
            }
          });
        }
        const result = await original.call(this, name, callback);
        if (name === 'strawberry_pending_scores_v1' && activeRevision) {activeRevision.readQueue = true;}
        if (name === 'strawberry:player-identity-v1' && activeRevision?.readQueue && !activeRevision.paused) {
          activeRevision.paused = true;
          await new Promise<void>((release) => {
            (window as unknown as { releaseIdentity: () => void }).releaseIdentity = release;
          });
        }
        return result;
      };
    });
    await page.goto('/');
    await page.waitForFunction(() => typeof (window as unknown as { releaseIdentity?: unknown }).releaseIdentity === 'function');
    expect(state.posts).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).not.toBeNull();
    const toggle = preferences.getByLabel('オンラインランキングへ参加');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.evaluate(() => (window as unknown as { releaseIdentity: () => void }).releaseIdentity());
    await page.waitForFunction(() => (window as unknown as { syncStepFinished?: boolean }).syncStepFinished === true);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
    expect(state.posts).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
  } finally {
    await page.evaluate(() => (window as unknown as { releaseIdentity?: () => void }).releaseIdentity?.()).catch(() => undefined);
    await preferences.close();
  }
});

test('a new game starts while a queued score is waiting for the network', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the user-visible wait in WebKit.');
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  await setupRankingFixture(page, 'published', { beforeScore: async () => {markStarted(); await held;} });
  await page.addInitScript(() => {
    localStorage.setItem('player_name', 'Sync QA');
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{
      submissionId: 'pending-before-new-game', playerName: 'Sync QA', score: 1,
      gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 30_000,
      createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameSessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }]));
  });
  try {
    await page.goto('/');
    await expect(page.getByLabel('プレイヤー名')).toHaveValue('Sync QA');
    await started;
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toBeVisible({ timeout: 3_000 });
  } finally {release();}
});

test('a score history waits for another tab to release its write lock', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Verify real cross-tab locks in WebKit.');
  await setupRankingFixture(page, 'offline');
  await startFlagRound(page);
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'offline');
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    const name = 'strawberry:ranking-storage:strawberry_player_history_v2_flag_rush';
    await otherTab.evaluate((lockName) => new Promise<void>((acquired) => {
      void navigator.locks.request(lockName, async () => {
        const held = new Promise<void>((release) => {
          (window as unknown as { releaseHistoryLock: () => void }).releaseHistoryLock = release;
        });
        acquired();
        await held;
      });
    }), name);
    await completeFlagRound(page);
    await expect.poll(() => otherTab.evaluate(async (lockName) => (
      (await navigator.locks.query()).pending?.some(({ name: requested }) => requested === lockName) ?? false
    ), name)).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBeNull();
    await otherTab.evaluate(() => (window as unknown as { releaseHistoryLock: () => void }).releaseHistoryLock());
    await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).not.toBeNull();
  } finally {await otherTab.close();}
});

test('a pending score waits for another tab to release the queue lock', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Verify real cross-tab locks in WebKit.');
  const state = await setupRankingFixture(page, 'pending');
  await startFlagRound(page);
  const otherTab = await context.newPage();
  try {
    await setupRankingFixture(otherTab, 'pending');
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    await otherTab.evaluate(() => new Promise<void>((acquired) => {
      void navigator.locks.request('strawberry_pending_scores_v1', async () => {
        const held = new Promise<void>((release) => {
          (window as unknown as { releasePendingLock: () => void }).releasePendingLock = release;
        });
        acquired();
        await held;
      });
    }));
    await completeFlagRound(page);
    await expect.poll(() => state.posts).toBeGreaterThan(0);
    await expect.poll(() => otherTab.evaluate(async () => (
      (await navigator.locks.query()).pending?.some(({ name }) => name === 'strawberry_pending_scores_v1') ?? false
    ))).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
    await otherTab.evaluate(() => (window as unknown as { releasePendingLock: () => void }).releasePendingLock());
    await expect(page.getByText('送信待ちとして保存', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).not.toBeNull();
  } finally {
    await otherTab.close();
  }
});
