import { expect, test } from '@playwright/test';
import { setupRankingFixture, finishFlagRound } from './rankingFixture';

test('a failed leaderboard read becomes an empty public ranking only after a successful retry', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise leaderboard recovery in WebKit.');
  await setupRankingFixture(page, 'published');
  let reads = 0;
  await page.route('http://127.0.0.1:43999/rankings**', async (route) => {
    reads += 1;
    await route.fulfill({
      status: reads === 1 ? 403 : 200,
      headers: { 'access-control-allow-origin': '*' },
      json: reads === 1 ? { error: 'unavailable' } : [],
    });
  });
  await page.goto('/');
  await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
  await expect(page.getByText('表示できるランキングがありません。')).toHaveCount(0);
  await page.getByRole('button', { name: 'ランキングを再読み込み' }).click();
  await expect(page.getByText('表示できるランキングがありません。')).toBeVisible();
  await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toHaveCount(0);
  expect(reads).toBe(2);
});

test('a wrong-region leaderboard cannot replace the saved regional ranking', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise regional cache protection in WebKit.');
  await setupRankingFixture(page, 'published');
  let correctRegion = false;
  await page.route('http://127.0.0.1:43999/rankings**', async (route) => {
    const url = new URL(route.request().url());
    const isShikoku = url.searchParams.get('gameType') === 'island_rush'
      && url.searchParams.get('islandRegion') === 'shikoku';
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: isShikoku ? [{
      id: correctRegion ? 'fresh-shikoku' : 'wrong-kanto', playerName: correctRegion ? '四国の新記録' : '関東の誤応答',
      score: 12, gameType: 'island_rush', islandRegion: correctRegion ? 'shikoku' : 'kanto',
      createdAt: new Date().toISOString(), publicRank: 1,
    }] : [] });
  });
  await page.addInitScript(() => {
    localStorage.setItem('public_v3_island_game_rankings_shikoku', JSON.stringify([{ id: 'cached-shikoku',
      playerName: '四国の保存記録', score: 7, gameType: 'island_rush', islandRegion: 'shikoku',
      createdAt: '2026-01-01T00:00:00.000Z', publicRank: 1, isCurrentPlayer: true }]));
  });
  await page.goto('/');
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await page.getByRole('button', { name: /^四国を出題エリアに選択/ }).click();
  await expect(page.getByText('最新のランキングを取得できないため、保存済みの公開ランキングを表示しています。')).toBeVisible();
  await expect(page.getByText('四国の保存記録', { exact: true })).toBeVisible();
  await expect(page.getByText('関東の誤応答', { exact: true })).toHaveCount(0);
  const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('public_v3_island_game_rankings_shikoku') ?? '[]')) as { id: string }[];
  expect(cached.map(({ id }) => id)).toEqual(['cached-shikoku']);
  correctRegion = true;
  await page.getByRole('button', { name: 'ランキングを再読み込み' }).click();
  await expect(page.getByText('四国の新記録', { exact: true })).toBeVisible();
  await expect(page.getByText('四国の保存記録', { exact: true })).toHaveCount(0);
});

test('a duplicate-ID leaderboard keeps the saved ranking until a valid retry', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise invalid-response recovery in WebKit.');
  await setupRankingFixture(page, 'published');
  let validResponse = false;
  await page.route('http://127.0.0.1:43999/rankings**', async (route) => {
    const entry = { id: 'duplicate-id', playerName: '新しい記録', score: 12, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z', publicRank: 1 };
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      json: validResponse ? [entry] : [entry, { ...entry, playerName: '不正な重複', score: 999 }] });
  });
  await page.addInitScript(() => {
    localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{ id: 'cached-score',
      playerName: '保存済み記録', score: 7, gameType: 'strawberry_rush', islandRegion: 'all',
      createdAt: '2026-01-01T00:00:00.000Z', publicRank: 1, isCurrentPlayer: true }]));
  });
  await page.goto('/');
  await expect(page.getByText('最新のランキングを取得できないため、保存済みの公開ランキングを表示しています。')).toBeVisible();
  await expect(page.getByText('保存済み記録', { exact: true })).toBeVisible();
  await expect(page.getByText('不正な重複', { exact: true })).toHaveCount(0);
  const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('public_v3_strawberry_game_rankings') ?? '[]')) as { id: string }[];
  expect(cached.map(({ id }) => id)).toEqual(['cached-score']);
  validResponse = true;
  await page.getByRole('button', { name: 'ランキングを再読み込み' }).click();
  await expect(page.getByText('新しい記録', { exact: true })).toBeVisible();
  await expect(page.getByText('保存済み記録', { exact: true })).toHaveCount(0);
});

test('a period leaderboard recovers its own rank after an API outage', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise period recovery in WebKit.');
  await setupRankingFixture(page, 'published');
  let available = false;
  await page.route('http://127.0.0.1:43999/rankings**', async (route) => {
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      status: available ? 200 : 403,
      json: available ? [{ id: 'daily-score', playerName: '今日の記録', score: 9,
        gameType: 'strawberry_rush', islandRegion: 'all', createdAt: new Date().toISOString(), publicRank: 3 }]
        : { error: 'unavailable' },
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{
      id: 'cached-all-time', playerName: '全体の記録', score: 12, gameType: 'strawberry_rush',
      createdAt: new Date().toISOString(), publicRank: 19,
    }]));
  });
  await page.goto('/');
  await expect(page.getByLabel('19位、全体の記録、12個')).toBeVisible();
  await page.getByRole('button', { name: '日別ランキング' }).click();
  await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
  await expect(page.getByText('全体の記録')).toHaveCount(0);
  available = true;
  await page.getByRole('button', { name: 'ランキングを再読み込み' }).click();
  await expect(page.getByLabel('3位、今日の記録、9個')).toBeVisible();
});

test('a lower new score shows the current player’s existing best rank', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the personal-best result in WebKit.');
  const state = await setupRankingFixture(page, 'published');
  state.entries.push({ id: 'previous-best-score', playerName: 'Ranking QA', score: 5, gameType: 'flag_rush',
    islandRegion: 'all', createdAt: new Date().toISOString(), publicRank: 2, isCurrentPlayer: true });
  await finishFlagRound(page);
  await expect(page.getByText('自己最高 2位', { exact: true })).toBeVisible();
  await expect(page.getByText('上位30位に未掲載', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('2位、Ranking QA、5問、あなたの記録')).toBeVisible();
  await page.getByRole('button', { name: '日別ランキング' }).click();
  await expect(page.getByText('選択期間の自己最高 2位', { exact: true })).toBeVisible();
});

test('private online history can be read with its token when the saved name is missing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise name-independent remote history in WebKit.');
  await setupRankingFixture(page, 'published');
  let authorization = '';
  await page.route('http://127.0.0.1:43999/players/me/history**', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization',
      'access-control-allow-methods': 'GET,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    authorization = route.request().headers().authorization ?? '';
    await route.fulfill({ headers, json: [{
      id: 'remote-score-without-name', playerName: '以前の名前', score: 7, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z',
    }] });
  });
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');});
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await expect(page.getByRole('textbox', { name: 'プレイヤー名' })).toHaveValue('');
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  await expect(page.getByLabel(/^7個、/)).toBeVisible();
  expect(authorization).toBe('Bearer aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
});

for (const scenario of ['unavailable', 'unavailable-empty', 'invalid-identity'] as const) {
test(`private history explains when only local data is available: ${scenario}`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise private history fallback in WebKit.');
  await setupRankingFixture(page, 'published');
  await page.route('http://127.0.0.1:43999/players/me/history**', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization',
      'access-control-allow-methods': 'GET,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    await route.fulfill({ status: 403, headers, json: { error: 'unavailable' } });
  });
  await page.addInitScript((kind) => {
    localStorage.setItem('player_private_token_v1', kind === 'invalid-identity' ? 'broken-identity'
      : 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_player_history_v2_strawberry_rush', JSON.stringify(kind === 'unavailable-empty' ? [] : [{
      id: 'cached-private-history', playerName: '以前の名前', score: 7, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z',
    }]));
  }, scenario);
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  if (scenario === 'unavailable-empty') {await expect(page.getByText('表示できる履歴はありません。')).toBeVisible();}
  else {await expect(page.getByLabel(/^7個、/)).toBeVisible();}
  await expect(page.getByText(scenario === 'invalid-identity'
    ? '公開記録の認証情報を読み取れないため、端末の履歴を表示しています。'
    : '公開履歴を確認できないため、端末の履歴を表示しています。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(scenario === 'invalid-identity'
    ? 'broken-identity' : 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
});
}

test('home loads only the selected leaderboard, offers retry and drops a superseded response', async ({ page }) => {
  const requested: string[] = [];
  let releaseIsland!: () => void;
  const islandHold = new Promise<void>((resolve) => {releaseIsland = resolve;});
  let failFlag = true;
  await page.route('http://127.0.0.1:43999/rankings?*', async (route) => {
    const mode = new URL(route.request().url()).searchParams.get('gameType') ?? '';
    requested.push(mode);
    const headers = { 'access-control-allow-origin': '*' };
    if (mode === 'island_rush') {await islandHold;}
    if (mode === 'flag_rush' && failFlag) {
      await route.fulfill({ status: 403, headers, json: { error: 'unavailable' } });
      return;
    }
    const labels: Record<string, string> = { strawberry_rush: 'いちご記録', island_rush: '島の古い応答', flag_rush: '国旗記録' };
    const label = labels[mode];
    await route.fulfill({ headers, json: [{ id: mode, playerName: label, score: 2,
      gameType: mode, islandRegion: 'all', createdAt: '2026-11-25T00:00:00.000Z' }] })
      .catch((error: unknown) => {if (mode !== 'island_rush') {throw error;}});
  });
  try {
    await page.goto('/');
    await expect(page.getByText('いちご記録', { exact: true })).toBeVisible();
    expect(requested).toEqual(['strawberry_rush']);
    const islandRequest = page.waitForRequest((request) => request.url().includes('gameType=island_rush'));
    await page.getByRole('button', { name: '島モードを選択' }).click();
    await islandRequest;
    await page.getByRole('button', { name: '国旗モードを選択' }).click();
    const retry = page.getByRole('button', { name: 'ランキングを再読み込み' });
    await expect(retry).toBeVisible();
    failFlag = false;
    await retry.click();
    await expect(page.getByText('国旗記録', { exact: true })).toBeVisible();
    releaseIsland();
    await expect(page.getByText('島の古い応答', { exact: true })).toHaveCount(0);
    expect(requested).toEqual(['strawberry_rush', 'island_rush', 'flag_rush', 'flag_rush']);
  } finally {releaseIsland();}
});

test('a delayed private history cannot replace the newly selected mode or change score units', async ({ page }) => {
  await setupRankingFixture(page, 'published');
  await page.addInitScript(() => {
    localStorage.setItem('player_name', 'History QA');
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  });
  let releaseFlag!: () => void;
  const heldFlag = new Promise<void>((resolve) => {releaseFlag = resolve;});
  await page.route('http://127.0.0.1:43999/players/me/history?*', async (route) => {
    if (route.request().method() !== 'GET') {await route.fallback(); return;}
    const gameType = new URL(route.request().url()).searchParams.get('gameType');
    if (gameType === 'flag_rush') {await heldFlag;}
    const score = gameType === 'strawberry_rush' ? 2 : gameType === 'flag_rush' ? 9 : 7;
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: [{ id: gameType, gameType, score, playerName: 'History QA', createdAt: '2026-11-25T00:00:00Z' }],
    });
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
    await expect(page.getByLabel(/^2個、/)).toBeVisible();

    const flagRequested = page.waitForRequest((request) => request.method() === 'GET'
      && request.url().includes('/players/me/history?gameType=flag_rush'));
    await page.getByRole('button', { name: '国旗モードを選択' }).click();
    await flagRequested;
    await expect(page.getByLabel(/^2[個問]、/)).toHaveCount(0);
    await page.getByRole('button', { name: '色モードを選択' }).click();
    await expect(page.getByLabel(/^7問、/)).toBeVisible();
    releaseFlag();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush')))
      .toContain('"score":9');
    await expect(page.getByLabel(/^7問、/)).toBeVisible();
    await expect(page.getByLabel(/^9問、/)).toHaveCount(0);
  } finally {releaseFlag();}
});
