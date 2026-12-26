import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { setupRankingFixture, finishFlagRound } from './rankingFixture';

test('a mismatched game session starts a local-only game without posting its score', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise invalid session fallback in WebKit.');
  const fixture = await setupRankingFixture(page, 'published');
  await page.route('http://127.0.0.1:43999/game-sessions', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    const now = new Date();
    await route.fulfill({ headers, json: { id: randomUUID(), gameType: 'color_rush', islandRegion: 'all',
      startedAt: now.toISOString(), expiresAt: new Date(now.getTime() + 900_000).toISOString() } });
  });
  await finishFlagRound(page);
  await expect(page.getByText('公開ランキングに参加せず開始したため、スコアは端末履歴だけに保存しました。')).toBeVisible();
  expect(fixture.posts).toBe(0);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_history_v2_flag_rush') ?? '[]')) as { score: number }[];
  expect(history).toHaveLength(1);
  expect(history[0].score).toBe(1);
});

test('a different score in a successful response stays pending instead of showing saved', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise incorrect score responses in WebKit.');
  await setupRankingFixture(page, 'published');
  const submittedIds: string[] = [];
  await page.route('http://127.0.0.1:43999/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    const body = route.request().postDataJSON() as Record<string, unknown>;
    submittedIds.push(String(body.submissionId));
    await route.fulfill({ status: 201, headers, json: { id: 'different-score', playerName: body.playerName,
      score: body.score, gameType: body.gameType, islandRegion: body.islandRegion, createdAt: new Date().toISOString() } });
  });
  await finishFlagRound(page);
  await expect.poll(() => submittedIds.length).toBeGreaterThan(0);
  await page.clock.runFor(2_000);
  await expect(page.getByText('送信待ちとして保存', { exact: true })).toBeVisible();
  await expect(page.getByText(/公開保存を確認できなかったため端末に保存しました/)).toBeVisible();
  await expect(page.getByText('ランキングにスコアを保存しました。')).toHaveCount(0);
  const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_pending_scores_v1') ?? '[]')) as { submissionId: string }[];
  expect(queue).toHaveLength(1);
  expect(submittedIds).toHaveLength(2);
  expect(submittedIds.every((id) => id === queue[0].submissionId)).toBe(true);
});

test('a penalty that ends a game reports the answer time rather than the shifted deadline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise penalty expiry in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {Math.random = () => 0;});
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByLabel('プレイヤー名').fill('ペナルティ');
  await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢1、/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  await page.clock.fastForward(30_000);
  const submitted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/scores'));
  await page.getByRole('button', { name: /^選択肢2、/ }).click();
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  const durationMs = (await submitted).postDataJSON().durationMs as number;
  expect(durationMs).toBeGreaterThanOrEqual(30_000);
  expect(durationMs).toBeLessThan(32_000);
});

test('a long simulated suspension does not submit the time spent after the deadline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise a long suspension in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {
    Math.random = () => 0;
    const originalNow = Date.now.bind(Date);
    const state = { offset: 0, visibility: 'visible' };
    (window as unknown as { suspension: typeof state }).suspension = state;
    Date.now = () => originalNow() + state.offset;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state.visibility });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByLabel('プレイヤー名').fill('復帰テスト');
  await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢1、/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  const submitted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/scores'));
  await page.evaluate(() => {
    const state = (window as unknown as { suspension: { offset: number; visibility: string } }).suspension;
    state.visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    state.offset = 600_000;
    state.visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  const durationMs = (await submitted).postDataJSON().durationMs as number;
  expect(durationMs).toBeGreaterThanOrEqual(30_000);
  expect(durationMs).toBeLessThan(32_000);
});

test('strawberry memory challenges retain the finished game duration', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise memory challenge duration in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {Math.random = () => 0.99;});
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('記憶テスト');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢2、/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  await page.clock.fastForward(35_000);
  const submitted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/scores'));
  for (const title of ['記憶チャレンジ', '最終記憶チャレンジ']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^選択肢1、/ }).click();
    await page.clock.fastForward(1_300);
  }
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  const durationMs = (await submitted).postDataJSON().durationMs as number;
  expect(durationMs).toBeGreaterThanOrEqual(29_000);
  expect(durationMs).toBeLessThan(31_000);
});

test('rapid conflicting memory answers use the first answer and publish once', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise rapid memory answers with ranking enabled in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {Math.random = () => 0.99;});
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('連打テスト');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  const choices = page.getByRole('button', { name: /^選択肢[12]、/ });
  await expect(choices).toHaveCount(2);
  const labels = await choices.evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? ''));
  const distractor = labels.find((label) => !label.endsWith('、いちご'))?.split('、')[1];
  expect(distractor).toBeTruthy();
  await page.getByRole('button', { name: /^選択肢2、いちご$/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  await page.clock.fastForward(35_000);
  for (const title of ['記憶チャレンジ', '最終記憶チャレンジ']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.evaluate((answer) => {
      const options = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="選択肢"]')];
      const correct = options.find((option) => option.getAttribute('aria-label')?.endsWith(`、${answer}`));
      const other = options.find((option) => option !== correct);
      if (!correct || !other) {throw new Error('Expected memory choices were not present.');}
      correct.click();
      other.click();
    }, distractor);
    await expect(page.getByText('正解！', { exact: true })).toBeVisible();
    await page.clock.runFor(1_300);
  }
  await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible();
  await page.clock.runFor(1_000);
  expect(state.posts).toBe(1);
  expect(state.entries).toEqual([expect.objectContaining({ playerName: '連打テスト', score: 13 })]);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_history_v2_strawberry_rush') ?? '[]')) as unknown[];
  expect(history).toHaveLength(1);
});

for (const publication of ['published', 'pending'] as const) {
test(`${publication} result warns when the device history is damaged`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the result warning in WebKit.');
  await page.addInitScript(() => {localStorage.setItem('strawberry_player_history_v2_flag_rush', '{');});
  await setupRankingFixture(page, publication);
  await finishFlagRound(page);
  await expect(page.getByText('端末のスコア履歴には保存できませんでした。')).toBeVisible();
  if (publication === 'pending') {await expect(page.getByText(/送信待ちとして一時保存しました/)).toBeVisible();}
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBe('{');
});
}

test('a storage warning and replay are visible in compact landscape results', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise compact landscape in WebKit.');
  await page.setViewportSize({ width: 568, height: 320 });
  await page.addInitScript(() => {localStorage.setItem('strawberry_player_history_v2_flag_rush', '{');});
  await setupRankingFixture(page, 'pending');
  await finishFlagRound(page);
  const replay = page.getByRole('button', { name: '国旗モードをもう一度遊ぶ' });
  const home = page.getByRole('button', { name: 'ホームに戻る' });
  const warning = page.getByText('端末のスコア履歴には保存できませんでした。');
  const dismissWarning = page.getByRole('alert').filter({ hasText: '端末のスコア履歴には保存できませんでした。' })
    .getByRole('button', { name: '通知を閉じる' });
  await expect(replay).toBeInViewport({ ratio: 0.99 });
  await expect(home).toBeInViewport({ ratio: 0.99 });
  await expect(warning).toBeInViewport({ ratio: 0.99 });
  await expect(dismissWarning).toBeInViewport({ ratio: 0.99 });
  const [replayBox, homeBox, warningBox] = await Promise.all([replay.boundingBox(), home.boundingBox(), warning.boundingBox()]);
  expect(replayBox!.y + replayBox!.height).toBeLessThanOrEqual(warningBox!.y);
  expect(homeBox!.y + homeBox!.height).toBeLessThanOrEqual(warningBox!.y);
  await dismissWarning.click();
  await expect(warning).toHaveCount(0);
});

test('a confirmed score shows its public rank and a loading state on period change', async ({ page }) => {
  const state = await setupRankingFixture(page, 'published');
  await finishFlagRound(page);
  await expect(page.getByText('全体 1位', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeFocused();
  await page.getByRole('button', { name: '日別ランキング' }).click();
  await expect(page.getByText('ランキングを読み込み中', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('上位30位に未掲載')).toHaveCount(0);
  await expect(page.getByText('選択期間 1位', { exact: true })).toBeVisible();
  expect(state.posts).toBe(1);
});

test('the island score duration starts after the initial images are available', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'One browser run covers the scoring payload.');
  const state = await setupRankingFixture(page, 'published');
  let releaseImages!: () => void;
  const held = new Promise<void>((resolve) => {releaseImages = resolve;});
  await page.route('**/*.svg', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.addInitScript(() => {Math.random = () => 0.5;});
    await page.clock.install();
    await page.goto('/');
    await page.getByRole('button', { name: '島モードを選択' }).click();
    await page.getByLabel('プレイヤー名').fill('Island QA');
    await page.getByRole('button', { name: '島モードでゲームを開始' }).click();
    const correct = page.getByRole('button', { name: /^選択肢2、/ });
    await expect(correct).toBeDisabled();
    await page.clock.fastForward(8_000);
    releaseImages();
    await correct.click();
    const posted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/scores'));
    await page.clock.fastForward(32_000);
    const score = (await posted).postDataJSON() as { durationMs: number; gameType: string; score: number };
    expect(score).toMatchObject({ gameType: 'island_rush', score: 1 });
    expect(score.durationMs).toBeGreaterThanOrEqual(30_000);
    expect(score.durationMs).toBeLessThan(36_000);
    await expect(page.getByText('全体 1位', { exact: true })).toBeVisible();
    expect(state.posts).toBe(1);
  } finally {releaseImages();}
});

test('replay is available on a small screen while a saved score waits for its public rank', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let releaseRead!: () => void;
  let releaseReplay!: () => void;
  const replayHeld = new Promise<void>((resolve) => {releaseReplay = resolve;});
  const state = await setupRankingFixture(page, 'published', {
    failFirstReadAfterSave: new Promise<void>((resolve) => {releaseRead = resolve;}),
    beforeGameSession: async (count) => {if (count > 1) {await replayHeld;}},
  });
  try {
    await finishFlagRound(page);
    await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible();
    const replay = page.getByRole('button', { name: '国旗モードをもう一度遊ぶ' });
    await expect(replay).toBeEnabled();
    await expect(replay).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByText('ランキングを読み込み中', { exact: true }).first()).toBeVisible();
    releaseRead();
    await expect(page.getByText('公開順位を確認できません', { exact: true })).toBeVisible();
    await expect(page.getByText('上位30位に未掲載')).toHaveCount(0);
    await expect(page.getByText('表示できるランキングがありません。')).toHaveCount(0);
    await page.getByRole('button', { name: 'ランキングを再読み込み' }).click();
    await expect(page.getByText('全体 1位', { exact: true })).toBeVisible();
    await replay.click();
    await expect(replay).toBeDisabled();
    await expect(page.getByRole('button', { name: 'ホームに戻る' })).toBeDisabled();
    releaseReplay();
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toBeVisible();
    expect(state.posts).toBe(1);
    expect(state.sessions).toBe(2);
  } finally {
    releaseRead();
    releaseReplay();
  }
});

test('fast repeated activation starts one session and keeps the selected game during preparation', async ({ page }) => {
  let releaseStart!: () => void;
  const held = new Promise<void>((resolve) => {releaseStart = resolve;});
  const state = await setupRankingFixture(page, 'published', { beforeGameSession: () => held });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: '島モードを選択' }).click();
    const name = page.getByLabel('プレイヤー名');
    const start = page.getByRole('button', { name: '島モードでゲームを開始' });
    await name.fill('Ranking QA');
    await expect(start).toBeEnabled();
    await start.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(start).toBeDisabled();
    await expect(name).not.toBeEditable();
    await expect(page.getByRole('button', { name: 'マイページを開く' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '色モードを選択' })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^関東を出題エリアに選択/ })).toBeDisabled();
    releaseStart();
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toBeVisible();
    await expect(page.getByLabel('出題エリア、日本全国、415島')).toBeVisible();
    expect(state.sessions).toBe(1);
  } finally {releaseStart();}
});

for (const scenario of ['offline', 'pending', 'rejected'] as const) {
  test(`${scenario} results are not presented as published scores`, async ({ page }) => {
    const state = await setupRankingFixture(page, scenario);
    await finishFlagRound(page);
    await expect(page.getByText(scenario === 'pending' ? '送信待ちとして保存' : '端末履歴のみ', { exact: true })).toBeVisible();
    await expect(page.getByText('全体 1位', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel(/1位、Ranking QA/)).toHaveCount(0);
    expect(state.posts).toBe(scenario === 'offline' ? 0 : scenario === 'rejected' ? 1 : 2);
    if (scenario === 'rejected') {
      await expect(page.getByText('公開ランキングへの投稿は受け付けられませんでした。')).toBeVisible();
      await page.reload();
      await page.getByRole('button', { name: 'マイページを開く' }).click();
      await page.getByRole('button', { name: '国旗モードを選択' }).click();
      await page.getByRole('button', { name: '国旗モードのスコア履歴を表示' }).click();
      await expect(page.getByLabel(/^1問、/)).toBeVisible();
    }
  });
}
