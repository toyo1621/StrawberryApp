import { devices, expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const api = 'http://127.0.0.1:43999';

test('clock skew and simulated sleep publish the game deadline, not the later resume time', async ({ browser, baseURL, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise clock skew against the local API in iPad WebKit.');
  test.setTimeout(80_000);
  const token = randomUUID();
  const headers = { authorization: `Bearer ${token}` };
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL, userAgent: `clock-skew-${randomUUID()}` });
  try {
    const page = await context.newPage();
    await page.addInitScript((value) => {
      localStorage.setItem('player_private_token_v1', value);
      const originalDate = Date;
      (window as unknown as { clockOffset: number }).clockOffset = 60 * 60_000;
      const offset = () => (window as unknown as { clockOffset: number }).clockOffset;
      const originalElapsedNow = performance.now.bind(performance);
      const clock = { visibility: 'visible', elapsedOffset: 0, frozenAt: null as number | null };
      (window as unknown as { testClock: typeof clock }).testClock = clock;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => clock.visibility });
      Object.defineProperty(performance, 'now', { configurable: true,
        value: () => clock.frozenAt ?? originalElapsedNow() + clock.elapsedOffset });
      globalThis.Date = new Proxy(originalDate, {
        construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [target.now() + offset()], newTarget),
        apply: (target) => new target(target.now() + offset()).toString(),
        get: (target, key, receiver) => key === 'now' ? () => target.now() + offset() : Reflect.get(target, key, receiver),
      });
      Math.random = () => 0;
    }, token);
    await page.goto('/');
    expect(await page.evaluate(() => Math.abs(Date.now() - new Date().getTime()))).toBeLessThan(1_000);
    await page.getByLabel('プレイヤー名').fill('時計ずれ');
    await page.getByRole('button', { name: '色モードを選択' }).tap();
    const sessionResponse = page.waitForResponse((response) => response.url() === `${api}/game-sessions`
      && response.request().method() === 'POST');
    await page.getByRole('button', { name: '色モードでゲームを開始' }).tap();
    const session = await (await sessionResponse).json() as { expiresAt: string };
    expect(Date.parse(session.expiresAt)).toBeLessThan(await page.evaluate(() => Date.now()));
    await page.getByRole('button', { name: /^選択肢1、/ }).tap();
    await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
    const submission = page.waitForRequest((sent) => sent.url() === `${api}/scores` && sent.method() === 'POST');
    await page.evaluate(() => {
      const clock = (window as unknown as { testClock: { visibility: string; frozenAt: number | null } }).testClock;
      clock.visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      clock.frozenAt = performance.now();
    });
    await page.waitForTimeout(35_000);
    await page.evaluate(() => {
      const clock = (window as unknown as { testClock: { visibility: string; frozenAt: number | null; elapsedOffset: number } }).testClock;
      const frozenAt = clock.frozenAt!;
      clock.frozenAt = null;
      clock.elapsedOffset += frozenAt - performance.now();
      clock.visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.evaluate(() => { (window as unknown as { clockOffset: number }).clockOffset = -60 * 60_000; });
    await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible({ timeout: 40_000 });
    const durationMs = (await submission).postDataJSON().durationMs as number;
    expect(durationMs).toBeGreaterThanOrEqual(30_000);
    expect(durationMs).toBeLessThan(32_000);
    const history = await request.get(`${api}/players/me/history?gameType=color_rush`, { headers });
    expect(history.status()).toBe(200);
    expect(await history.json()).toEqual([expect.objectContaining({ playerName: '時計ずれ', score: 1 })]);
  } finally {
    await context.close();
    const cleanup = await request.delete(`${api}/players/me/scores`, { headers });
    expect(cleanup.status()).toBe(200);
  }
});

test('a lower score shows the actual previous best from the local D1 leaderboard', async ({ browser, baseURL, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise a real personal-best result in iPad WebKit.');
  test.setTimeout(80_000);
  const token = randomUUID();
  const headers = { authorization: `Bearer ${token}` };
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL });
  try {
    const session = await request.post(`${api}/game-sessions`, { headers, data: { gameType: 'color_rush', islandRegion: 'all' } });
    expect(session.status()).toBe(201);
    const sessionId = (await session.json() as { id: string }).id;
    const score = await request.post(`${api}/scores`, { headers, data: {
      submissionId: randomUUID(), gameSessionId: sessionId, playerName: 'Best QA', score: 2,
      gameType: 'color_rush', islandRegion: 'all', durationMs: 1_000,
    } });
    expect(score.status()).toBe(201);
    const page = await context.newPage();
    await page.addInitScript((value) => {localStorage.setItem('player_private_token_v1', value); Math.random = () => 0;}, token);
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Best QA');
    await page.getByRole('button', { name: '色モードを選択' }).tap();
    await page.getByRole('button', { name: '色モードでゲームを開始' }).tap();
    await page.getByRole('button', { name: /^選択肢1、/ }).tap();
    await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
    await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('自己最高 1位', { exact: true })).toBeVisible();
    await expect(page.getByLabel('1位、Best QA、2問、あなたの記録')).toBeVisible();
  } finally {
    await context.close();
    const cleanup = await request.delete(`${api}/players/me/scores`, { headers });
    expect(cleanup.status()).toBe(200);
  }
});

test('a browser can read the retry delay from the local API rate limit', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'One WebKit run covers browser CORS with the local API.');
  const context = await browser.newContext({ baseURL, userAgent: `retry-after-${crypto.randomUUID()}` });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const remaining = 15_000 - Date.now() % 15_000;
    if (remaining < 4_000) {await page.waitForTimeout(remaining + 100);}
    const results = await page.evaluate(async (url) => {
      const token = crypto.randomUUID();
      const body = JSON.stringify({ submissionId: 'rate_limit_test_000001', gameSessionId: crypto.randomUUID(),
        playerName: '確認用', score: 1, gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 1_000 });
      return Promise.all(Array.from({ length: 9 }, async () => {
        const response = await fetch(`${url}/scores`, { method: 'POST', headers: {
          authorization: `Bearer ${token}`, 'content-type': 'application/json',
        }, body });
        return { status: response.status, retryAfter: response.headers.get('retry-after') };
      }));
    }, api);
    expect(results.filter(({ status }) => status === 400)).toHaveLength(8);
    expect(results.filter(({ status }) => status === 429)).toEqual([{ status: 429, retryAfter: '60' }]);
  } finally {await context.close();}
});

test('an iPad island game publishes only to its selected regional leaderboard', async ({ browser, baseURL, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise a regional island result against local D1 in iPad WebKit.');
  test.setTimeout(80_000);
  const token = randomUUID();
  const headers = { authorization: `Bearer ${token}` };
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL, userAgent: `island-region-${randomUUID()}` });
  try {
    const page = await context.newPage();
    await page.addInitScript((value) => {
      localStorage.setItem('player_private_token_v1', value);
      Math.random = () => 0.5;
    }, token);
    await page.goto('/');
    await page.getByRole('button', { name: '島モードを選択' }).tap();
    await page.getByRole('button', { name: /^四国を出題エリアに選択/ }).tap();
    await page.getByLabel('プレイヤー名').fill('地域照合');
    const sessionResponse = page.waitForResponse((response) => response.url() === `${api}/game-sessions`
      && response.request().method() === 'POST');
    await page.getByRole('button', { name: '島モードでゲームを開始' }).tap();
    const session = await sessionResponse;
    expect(session.status()).toBe(201);
    expect(session.request().postDataJSON()).toMatchObject({ gameType: 'island_rush', islandRegion: 'shikoku' });
    const question = page.getByText('はどっち？', { exact: true });
    const target = (await question.locator('..').locator(':scope > *').first().innerText()).trim();
    expect(target).toMatch(/（(香川|徳島|愛媛|高知)県）$/);
    await page.getByRole('button', { name: `選択肢1、${target}の島影`, exact: true })
      .or(page.getByRole('button', { name: `選択肢2、${target}の島影`, exact: true })).tap();
    await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
    const submitted = page.waitForResponse((response) => response.url() === `${api}/scores`
      && response.request().method() === 'POST');
    await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible({ timeout: 40_000 });
    const response = await submitted;
    expect(response.status()).toBe(201);
    const saved = await response.json() as { id: string; islandRegion: string };
    expect(saved.islandRegion).toBe('shikoku');
    await expect(page.getByText('四国ランキング', { exact: true })).toBeVisible();
    await expect(page.getByLabel(/地域照合、1問、あなたの記録/)).toBeVisible();
    const regional = await request.get(`${api}/rankings?gameType=island_rush&islandRegion=shikoku&period=all`, { headers });
    const other = await request.get(`${api}/rankings?gameType=island_rush&islandRegion=kanto&period=all`, { headers });
    expect(regional.ok()).toBe(true);
    expect(other.ok()).toBe(true);
    expect(await regional.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: saved.id, score: 1 })]));
    expect(await other.json()).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: saved.id })]));
  } finally {
    await context.close();
    const cleanup = await request.delete(`${api}/players/me/scores`, { headers });
    expect(cleanup.status()).toBe(200);
  }
});

test('iPad WebKit reports, blocks, and unblocks a real local D1 ranking', async ({ browser, baseURL, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise moderation against local D1 in iPad WebKit.');
  const targetToken = randomUUID();
  const viewerToken = randomUUID();
  const targetHeaders = { authorization: `Bearer ${targetToken}`, 'user-agent': `moderation-target-${randomUUID()}` };
  const viewerHeaders = { authorization: `Bearer ${viewerToken}`, 'user-agent': `moderation-viewer-${randomUUID()}` };
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL, userAgent: viewerHeaders['user-agent'] });
  try {
    const session = await request.post(`${api}/game-sessions`, { headers: targetHeaders,
      data: { gameType: 'strawberry_rush', islandRegion: 'all' } });
    expect(session.status()).toBe(201);
    const sessionId = (await session.json() as { id: string }).id;
    const scoreId = randomUUID();
    const saved = await request.post(`${api}/scores`, { headers: targetHeaders, data: {
      submissionId: scoreId, gameSessionId: sessionId, playerName: '通報対象', score: 1,
      gameType: 'strawberry_rush', islandRegion: 'all', durationMs: 1_000,
    } });
    expect(saved.status()).toBe(201);
    const page = await context.newPage();
    await page.addInitScript((token) => {localStorage.setItem('player_private_token_v1', token);}, viewerToken);
    await page.goto('/');
    await page.getByRole('button', { name: '通報対象の通報・ブロック' }).click();
    await page.getByRole('button', { name: '名前を通報', exact: true }).click();
    await page.getByRole('radio', { name: '個人情報が含まれている' }).click();
    const reportResponse = page.waitForResponse((response) => response.url() === `${api}/ranking-reports`
      && response.request().method() === 'POST');
    await page.getByRole('button', { name: '通報を送信' }).click();
    const reported = await reportResponse;
    expect(reported.status()).toBe(200);
    const receipt = await reported.json() as { id: string; status: string };
    await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
    const repeated = await request.post(`${api}/ranking-reports`, { headers: viewerHeaders,
      data: { rankingId: scoreId, reason: 'personal_information' } });
    expect(await repeated.json()).toMatchObject({ id: receipt.id, status: 'received' });
    await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
    await expect(page.getByRole('button', { name: '通報対象の通報・ブロック' })).toHaveCount(0);
    const blocks = await request.get(`${api}/players/me/blocks`, { headers: viewerHeaders });
    expect(await blocks.json()).toEqual([expect.objectContaining({ rankingId: scoreId })]);
    const publicRanking = await request.get(`${api}/rankings?gameType=strawberry_rush&islandRegion=all&period=all`);
    expect(await publicRanking.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: scoreId })]));
    const reloadedRanking = page.waitForResponse((response) => response.url().includes('/rankings?')
      && response.request().method() === 'GET');
    await page.reload();
    const reloadedEntries = await (await reloadedRanking).json() as { id: string }[];
    expect(reloadedEntries.some(({ id }) => id === scoreId)).toBe(false);
    await expect(page.getByRole('button', { name: '通報対象の通報・ブロック' })).toHaveCount(0);
    await page.getByRole('button', { name: 'マイページを開く' }).tap();
    await page.getByRole('button', { name: '設定を開く' }).tap();
    await page.getByRole('button', { name: '通報対象のブロックを解除' }).tap();
    await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
    const afterUnblock = await request.get(`${api}/players/me/blocks`, { headers: viewerHeaders });
    expect(await afterUnblock.json()).toEqual([]);
    await page.getByRole('button', { name: '前の画面に戻る' }).tap();
    await page.getByRole('button', { name: 'ホームに戻る' }).tap();
    await expect(page.getByRole('button', { name: '通報対象の通報・ブロック' })).toBeVisible();
  } finally {
    await context.close();
    const viewerCleanup = await request.delete(`${api}/players/me/scores`, { headers: viewerHeaders });
    const targetCleanup = await request.delete(`${api}/players/me/scores`, { headers: targetHeaders });
    expect(viewerCleanup.status()).toBe(200);
    expect(targetCleanup.status()).toBe(200);
  }
});

test('iPad WebKit plays, publishes, reads private history, and erases the D1 score', async ({ browser, baseURL, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'One iPad WebKit run covers the real local API.');
  test.setTimeout(80_000);
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL });
  const name = 'D1 E2E';
  const rankingsUrl = `${api}/rankings?gameType=flag_rush&period=all`;
  const historyUrl = `${api}/players/me/history?gameType=flag_rush`;
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill(name);
    await page.getByRole('button', { name: '国旗モードを選択' }).tap();
    const session = page.waitForResponse((response) => response.url() === `${api}/game-sessions`
      && response.request().method() === 'POST');
    await page.getByRole('button', { name: '国旗モードでゲームを開始' }).tap();
    const created = await session;
    expect(created.status()).toBe(201);
    const authorization = await created.request().headerValue('authorization');
    if (!authorization) {throw new Error('The browser did not send player authorization.');}

    await expect(page.getByRole('button', { name: /^選択肢[12]、/ })).toHaveCount(2);
    const question = page.getByText('の国旗はどっち？', { exact: true });
    const country = (await question.locator('..').locator(':scope > *').first().innerText()).trim();
    await page.getByRole('button', { name: `選択肢1、${country}の国旗`, exact: true })
      .or(page.getByRole('button', { name: `選択肢2、${country}の国旗`, exact: true })).tap();
    await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
    // Let the browser timer expire normally so it agrees with the Worker's session clock.
    await expect(page.getByText('ランキングにスコアを保存しました。')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('全体 1位', { exact: true })).toBeVisible();
    await expect(page.getByLabel(/1位、D1 E2E、1問、あなたの記録/)).toBeVisible();

    const publicRead = await request.get(rankingsUrl);
    expect(publicRead.ok()).toBe(true);
    const visible = await publicRead.json() as { id: string; playerName: string; score: number; isCurrentPlayer?: boolean }[];
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ playerName: name, score: 1 });
    expect(visible[0]).not.toHaveProperty('isCurrentPlayer');
    expect(visible[0]).not.toHaveProperty('ownerHash');
    expect(visible[0]).not.toHaveProperty('owner_hash');
    expect((await request.get(historyUrl)).status()).toBe(401);

    await page.getByRole('button', { name: 'ホームに戻る' }).tap();
    await page.getByRole('button', { name: 'マイページを開く' }).tap();
    await page.getByRole('button', { name: '国旗モードを選択' }).tap();
    const history = page.waitForResponse((response) => response.url().startsWith(historyUrl) && response.ok());
    await page.getByRole('button', { name: '国旗モードのスコア履歴を表示' }).tap();
    expect(await (await history).json()).toEqual([expect.objectContaining({ id: visible[0].id, score: 1 })]);
    await expect(page.getByLabel(/^1問、/)).toBeVisible();

    await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).tap();
    await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).tap();
    await expect(page.getByText('1件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await expect(page.getByLabel('プレイヤー名')).toHaveValue('');
    const deletedHistory = await request.get(historyUrl, { headers: { authorization } });
    expect(deletedHistory.ok()).toBe(true);
    expect(await deletedHistory.json()).toEqual([]);
    await expect.poll(async () => (await request.get(rankingsUrl)).json()).toEqual([]);
  } finally {
    await context.close();
  }
});
