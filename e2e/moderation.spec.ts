import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';

const API = 'http://127.0.0.1:43999';
const block = { id: '11111111-1111-4111-8111-111111111111', rankingId: 'target-score', playerName: '確認対象', createdAt: '2026-10-23T00:00:00.000Z' };

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => console.error(`Browser exception: ${error.message}`));
  page.on('console', (message) => {if (message.type() === 'error') {console.error(`Browser console: ${message.text()}`);}});
  page.on('requestfailed', (request) => console.error(`Browser request failed: ${new URL(request.url()).pathname}: ${request.failure()?.errorText}`));
});

const mockApi = async (page: Page, state = { blocked: false, failReports: false, failRankings: false, sessionRejection: 'NAME_NOT_ALLOWED', scoreRequests: 0, reports: [] as Record<string, unknown>[], authorization: [] as { path: string; value: string }[] }) => {
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'content-type': 'application/json' };
    if (request.method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    state.authorization.push({ path, value: request.headers().authorization ?? '' });
    let body: unknown = [];
    let status = 200;
    if (path === '/rankings') {
      if (state.failRankings) {status = 503; body = { error: 'offline' };}
      else {
        const gameType = new URL(request.url()).searchParams.get('gameType');
        const entry = (id: string, playerName: string, score: number, isCurrentPlayer = false) => ({ id, playerName, score, gameType, islandRegion: 'all', createdAt: block.createdAt, publicRank: id === 'target-score' ? 1 : id === 'namesake-score' ? 2 : 3, ...(isCurrentPlayer ? { isCurrentPlayer } : {}) });
        body = [
          ...state.blocked ? [] : [entry('target-score', '確認対象', 100)],
          entry('namesake-score', '確認対象', 50),
          entry('my-score', '本人の記録', 10, Boolean(request.headers().authorization)),
        ];
      }
    } else if (path === '/game-sessions') {
      status = state.sessionRejection === 'NAME_NOT_ALLOWED' ? 400 : 403;
      body = { code: state.sessionRejection, error: '名前または公開ランキングへの参加を確認してください。' };
    } else if (path === '/scores') {state.scoreRequests += 1;
    } else if (path === '/ranking-reports') {
      state.reports.push(request.postDataJSON() as Record<string, unknown>);
      status = state.failReports ? 503 : 200;
      body = state.failReports ? { error: 'temporarily unavailable' } : { id: 'receipt', status: 'received' };
    } else if (path === '/players/me/blocks') {
      if (request.method() === 'POST') {state.blocked = true;}
      if (request.method() === 'DELETE') {state.blocked = false;}
      body = state.blocked ? [block] : [];
    } else if (path === '/players/me/best') {body = { score: 10 };}
    await route.fulfill({ status, headers, body: JSON.stringify(body) });
  });
  return state;
};

const assertAccessible = async (page: Page) => {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
};

test('rapid report submissions send only one request', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise rapid submission in WebKit.');
  const state = await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  await page.getByRole('button', { name: '通報を送信' }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([{ rankingId: 'target-score', reason: 'offensive' }]);
});

test('rapid block submissions send only one request', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise rapid submission in WebKit.');
  await mockApi(page);
  let blockRequests = 0;
  page.on('request', (request) => {
    if (request.url() === `${API}/players/me/blocks` && request.method() === 'POST') {blockRequests += 1;}
  });
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(blockRequests).toBe(1);
});

test('rapid unblock submissions send only one request', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise rapid submission in WebKit.');
  await mockApi(page);
  let unblockRequests = 0;
  page.on('request', (request) => {
    if (request.url() === `${API}/players/me/blocks` && request.method() === 'DELETE') {unblockRequests += 1;}
  });
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await page.getByRole('button', { name: '確認対象のブロックを解除' }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
  await page.waitForTimeout(500);
  expect(unblockRequests).toBe(1);
});

test('a failed unblock can be retried', async ({ page }, testInfo) => {
  test.skip(!['desktop-webkit', 'desktop-chromium'].includes(testInfo.project.name), 'Exercise keyboard recovery on desktop browsers.');
  await mockApi(page);
  let fail = true;
  await page.route(`${API}/players/me/blocks`, async (route) => {
    if (route.request().method() !== 'DELETE' || !fail) {await route.fallback(); return;}
    fail = false;
    await route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, json: { error: 'rejected' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  const unblock = page.getByRole('button', { name: '確認対象のブロックを解除' });
  await unblock.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('ブロック解除の結果を確認できません。通信を確認し、一覧を開き直してください。')).toBeVisible();
  await expect(unblock).toBeEnabled();
  await expect(unblock).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
});

test('keyboard focus stays in the blocked players section after unblocking', async ({ page }, testInfo) => {
  test.skip(!['desktop-webkit', 'desktop-chromium'].includes(testInfo.project.name), 'Exercise keyboard focus on desktop browsers.');
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  const unblock = page.getByRole('button', { name: '確認対象のブロックを解除' });
  await unblock.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ブロックしたプレイヤー' })).toBeFocused();
});

for (const result of ['success', 'failure'] as const) {
test(`unblocking does not steal focus moved during the ${result} request`, async ({ page }, testInfo) => {
  test.skip(!['desktop-webkit', 'desktop-chromium'].includes(testInfo.project.name), 'Exercise keyboard focus on desktop browsers.');
  await mockApi(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {release = resolve;});
  await page.route(`${API}/players/me/blocks`, async (route) => {
    if (route.request().method() === 'DELETE') {
      await held;
      if (result === 'failure') {
        await route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, json: { error: 'rejected' } });
        return;
      }
    }
    await route.fallback();
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
    await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
    await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: '設定を開く' }).click();
    const unblock = page.getByRole('button', { name: '確認対象のブロックを解除' });
    await unblock.focus();
    const request = page.waitForRequest((item) => item.url() === `${API}/players/me/blocks` && item.method() === 'DELETE');
    await page.keyboard.press('Enter');
    await request;
    const back = page.getByRole('button', { name: '前の画面に戻る' });
    await back.focus();
    release();
    if (result === 'success') {await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();}
    else {await expect(page.getByText('ブロック解除の結果を確認できません。通信を確認し、一覧を開き直してください。')).toBeVisible();}
    await expect(back).toBeFocused();
  } finally {release();}
});
}

test('report, block, restart, and unblock preserve namesakes and private data at desktop, 320px, and iPad sizes', async ({ page }, testInfo) => {
  const state = await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: '本人の記録の通報・ブロック' })).toHaveCount(1);
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  await page.getByRole('radio', { name: '個人情報が含まれている' }).click();
  await assertAccessible(page);
  await page.screenshot({ path: testInfo.outputPath('report-dialog.png'), fullPage: true });
  await page.getByRole('button', { name: '通報を送信' }).click();
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
  expect(state.reports).toEqual([{ rankingId: 'target-score', reason: 'personal_information' }]);
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await expect(page.getByLabel(/2位、確認対象、50/)).toBeVisible();
  await expect(page.getByText('本人の記録', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '本人の記録の通報・ブロック' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
  await assertAccessible(page);
  await page.screenshot({ path: testInfo.outputPath('blocked-settings.png'), fullPage: true });
  await page.getByRole('button', { name: '確認対象のブロックを解除' }).click();
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
  expect(state.authorization[0]).toEqual({ path: '/rankings', value: '' });
  const protectedRequests = state.authorization.filter(({ path }) => path !== '/rankings');
  expect(protectedRequests.length).toBeGreaterThan(0);
  expect(protectedRequests.every(({ value }) => /^Bearer [0-9a-f-]{36}$/i.test(value))).toBe(true);
  expect(new Set(protectedRequests.map(({ value }) => value)).size).toBe(1);
});

test('blocking the last visible player does not imply that the public leaderboard is empty', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the empty filtered leaderboard in WebKit.');
  const state = await mockApi(page);
  await page.route(`${API}/rankings?*`, async (route) => {
    const gameType = new URL(route.request().url()).searchParams.get('gameType');
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: state.blocked ? [] : [{
      id: 'target-score', playerName: '確認対象', score: 100, gameType, islandRegion: 'all',
      createdAt: block.createdAt, publicRank: 1,
    }] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByText('表示できるランキングがありません。')).toBeVisible();
  await expect(page.getByText('まだランキングがありません。')).toHaveCount(0);
  expect(state.blocked).toBe(true);
});

test('an unavailable block list is not presented as a confirmed empty list', async ({ page }, testInfo) => {
  test.skip(!['desktop-webkit', 'compact-mobile-chromium'].includes(testInfo.project.name), 'Exercise failure on WebKit and a narrow viewport.');
  await mockApi(page);
  let available = false;
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');});
  await page.route(`${API}/players/me/blocks`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,OPTIONS' } });
      return;
    }
    await route.fulfill({ status: available ? 200 : 503, headers: { 'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,OPTIONS' },
    json: available ? [] : { error: 'offline' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByText('ブロック一覧を更新できませんでした。')).toBeVisible();
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toHaveCount(0);
  const retry = page.getByRole('button', { name: 'ブロック一覧を再読み込み' });
  expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await assertAccessible(page);
  available = true;
  await retry.click();
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
  await expect(page.getByText('ブロック一覧を更新できませんでした。')).toHaveCount(0);
});

test('an invalid block-list response preserves saved blocks until a valid retry', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise invalid block response recovery in WebKit.');
  await mockApi(page);
  let valid = false;
  await page.addInitScript((savedBlock) => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_player_blocks_v1', JSON.stringify([savedBlock]));
  }, block);
  await page.route(`${API}/players/me/blocks`, async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'GET,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    await route.fulfill({ headers, json: valid ? [block] : [{ ...block, rankingId: '' }] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByText('ブロック一覧を更新できませんでした。')).toBeVisible();
  await expect(page.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_blocks_v1') ?? 'null'))).toEqual([block]);
  valid = true;
  await page.getByRole('button', { name: 'ブロック一覧を再読み込み' }).click();
  await expect(page.getByText('ブロック一覧を更新できませんでした。')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
});

test('moderation reports a damaged identity instead of suggesting a network failure', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged moderation identity in WebKit.');
  const state = await mockApi(page);
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'broken-identity');
    localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{
      id: 'target-score', playerName: '確認対象', score: 10, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: new Date().toISOString(), publicRank: 1,
    }]));
  });
  const warning = '公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。';
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  await page.getByRole('button', { name: '通報を送信' }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await page.getByRole('button', { name: 'ランキングの操作を閉じる' }).click();
  await page.evaluate(() => localStorage.setItem('strawberry_player_blocks_v1', JSON.stringify([{
    id: '11111111-1111-4111-8111-111111111111', rankingId: 'other-score', playerName: '別プレイヤー',
    createdAt: new Date().toISOString(),
  }])));
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await page.getByRole('button', { name: '別プレイヤーのブロックを解除' }).click();
  await expect(page.getByText(warning)).toBeVisible();
  expect(state.blocked).toBe(false);
  expect(state.reports).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe('broken-identity');
});

test('a saved block is not removed when the original identity is missing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise missing moderation identity in WebKit.');
  const state = await mockApi(page);
  await page.addInitScript((savedBlock) => {
    localStorage.setItem('strawberry_player_blocks_v1', JSON.stringify([savedBlock]));
  }, block);
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  const warning = '公開記録の認証情報を読み取れません。ランキング参加や記録の削除については運営にお問い合わせください。';
  await expect(page.getByText(warning)).toBeVisible();
  await page.getByRole('button', { name: '確認対象のブロックを解除' }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
  expect(state.authorization.some(({ path }) => path === '/players/me/blocks')).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_blocks_v1') ?? '[]').length)).toBe(1);
  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await page.getByLabel('プレイヤー名').fill('確認用');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeEnabled();
  expect(state.authorization.some(({ path }) => path === '/game-sessions')).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
});

test('failed reports do not show a false receipt and remain retryable', async ({ page }) => {
  const state = await mockApi(page);
  state.failReports = true;
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  await page.getByRole('button', { name: '通報を送信' }).click();
  await expect(page.getByText('処理を完了できませんでした。通信状態を確認して、もう一度お試しください。')).toBeVisible();
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toHaveCount(0);
  state.failReports = false;
  await page.getByRole('button', { name: '通報を送信' }).click();
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
  await page.getByRole('button', { name: 'ランキングの操作を閉じる' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
});

test('a redirected block request never sends its credentials to the redirect target', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise an actual redirect response in WebKit.');
  let attempts = 0;
  let authorizedAttempts = 0;
  let redirected = 0;
  const server = createServer((request, response) => {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
        'access-control-allow-methods': 'POST,OPTIONS', 'access-control-allow-private-network': 'true' });
      response.end();
      return;
    }
    if (request.method !== 'POST') {response.writeHead(405); response.end(); return;}
    if (request.url === '/capture') {
      redirected += 1;
      response.writeHead(503, { 'access-control-allow-origin': '*', 'retry-after': '60',
        'access-control-expose-headers': 'retry-after', 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'redirected' }));
      return;
    }
    attempts += 1;
    if (/^Bearer [0-9a-f-]{36}$/i.test(request.headers.authorization ?? '')) {authorizedAttempts += 1;}
    response.writeHead(307, { 'access-control-allow-origin': '*', location: '/capture' });
    response.end();
  });
  await new Promise<void>((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  try {
    const address = server.address();
    if (!address || typeof address === 'string') {throw new Error('Redirect test server did not start.');}
    await mockApi(page);
    await page.route('http://127.0.0.1:4173/', async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const policy = `connect-src 'self' ${API}`;
      if (!html.includes(policy)) {throw new Error('Expected preview CSP was not found.');}
      await route.fulfill({ response, body: html.replace(policy, `${policy} http://127.0.0.1:${address.port}`) });
    });
    await page.route(`${API}/players/me/blocks`, async (route) => {
      if (route.request().method() !== 'POST') {await route.fallback(); return;}
      await route.continue({ url: `http://127.0.0.1:${address.port}/redirect` });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
    await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
    await expect(page.getByText('ブロックの結果を確認できません。通信を確認し、設定のブロック一覧をご確認ください。')).toBeVisible();
    expect(attempts).toBeGreaterThan(0);
    expect(authorizedAttempts).toBeGreaterThan(0);
    expect(redirected).toBe(0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('corrupt player data gives a specific error before reporting or blocking', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise revision failure in WebKit.');
  const state = await mockApi(page);
  await page.addInitScript(() => {localStorage.setItem('strawberry_player_data_revision_v1', 'invalid');});
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  await page.getByRole('button', { name: '通報を送信' }).click();
  await expect(page.getByText('端末の保存状態を確認できないため、操作できません。')).toBeVisible();
  expect(state.reports).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  await page.getByRole('button', { name: '戻る', exact: true }).click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByText('端末の保存状態を確認できないため、操作できません。')).toBeVisible();
  expect(state.blocked).toBe(false);
});

test('a server block stays fail-closed when local storage and ranking reads fail', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise storage failure in WebKit.');
  await page.addInitScript(() => localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'));
  const state = await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
  await page.evaluate(() => {
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === 'public_v3_strawberry_game_rankings' && (window as unknown as { failCacheRemoval: boolean }).failCacheRemoval) {
        throw new Error('Simulated cache failure');
      }
      return original.call(this, key);
    };
    (window as unknown as { failCacheRemoval: boolean }).failCacheRemoval = true;
  });
  state.failRankings = true;
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByText('サーバーでは処理されましたが、端末にブロック状態を保存できませんでした。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('public_v3_strawberry_game_rankings'))).toContain('target-score');
  await page.getByRole('button', { name: 'ランキングの操作を閉じる' }).click();
  await expect(page.getByText('本人の記録', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(0);
  expect(state.blocked).toBe(true);
  await page.evaluate(() => {(window as unknown as { failCacheRemoval: boolean }).failCacheRemoval = false;});
  state.failRankings = false;
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
});

test('a lost block response does not reveal cached players while offline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise an uncertain block response in WebKit.');
  await page.addInitScript(() => localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'));
  const state = await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
  state.failRankings = true;
  await page.route(`${API}/players/me/blocks`, async (route) => {
    if (route.request().method() !== 'POST') {await route.fallback(); return;}
    state.blocked = true;
    await route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*', 'retry-after': '60' }, json: { error: 'response lost' } });
  });
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
  await expect(page.getByText('ブロックの結果を確認できません。通信を確認し、設定のブロック一覧をご確認ください。')).toBeVisible();
  await page.getByRole('button', { name: 'ランキングの操作を閉じる' }).click();
  await expect(page.getByText('本人の記録', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(0);
  expect(state.blocked).toBe(true);
});

test('blocking and unblocking refreshes rankings in another tab', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab moderation in WebKit.');
  const state = await mockApi(page);
  const other = await context.newPage();
  const settings = await context.newPage();
  try {
    await mockApi(other, state);
    await mockApi(settings, state);
    await page.goto('/');
    await other.goto('/');
    await settings.goto('/');
    await settings.getByRole('button', { name: 'マイページを開く' }).click();
    await settings.getByRole('button', { name: '設定を開く' }).click();
    await expect(settings.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
    await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
    await other.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
    await other.getByRole('button', { name: 'このプレイヤーをブロック' }).click();
    await expect(other.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(1);
    await expect(settings.getByRole('button', { name: '確認対象のブロックを解除' })).toBeVisible();
    await other.getByRole('button', { name: 'マイページを開く' }).click();
    await other.getByRole('button', { name: '設定を開く' }).click();
    await other.getByRole('button', { name: '確認対象のブロックを解除' }).click();
    await expect(page.getByRole('button', { name: '確認対象の通報・ブロック' })).toHaveCount(2);
    await expect(settings.getByText('ブロックしているプレイヤーはいません。')).toBeVisible();
  } finally {await other.close(); await settings.close();}
});

for (const action of ['report', 'block'] as const) {
test(`deletion in another tab waits for an in-flight ${action}`, async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise cross-tab moderation in WebKit.');
  await mockApi(page);
  await page.goto('/');
  test.skip(!(await page.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  const events: string[] = [];
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS' };
  await page.route(`${API}${action === 'report' ? '/ranking-reports' : '/players/me/blocks'}`, async (route) => {
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    if (route.request().method() !== 'POST') {await route.fallback(); return;}
    events.push('moderation-start');
    markStarted();
    await held;
    events.push('moderation-finish');
    await route.fulfill({ headers, json: action === 'report' ? { id: 'receipt', status: 'received' } : [block] });
  });
  const other = await context.newPage();
  try {
    await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
    if (action === 'report') {
      await page.getByRole('button', { name: '名前を通報', exact: true }).click();
      await page.getByRole('button', { name: '通報を送信' }).click();
    } else {await page.getByRole('button', { name: 'このプレイヤーをブロック' }).click();}
    await started;
    await mockApi(other);
    await other.route(`${API}/players/me/scores`, async (route) => {
      if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
      events.push('delete');
      await route.fulfill({ headers, json: { deleted: 0 } });
    });
    await other.goto('/');
    await other.getByRole('button', { name: 'マイページを開く' }).click();
    await other.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await other.evaluate(() => {
      const manager = Object.getPrototypeOf(navigator.locks) as { request: (name: string, callback: (lock: unknown) => unknown) => Promise<unknown> };
      const original = manager.request;
      manager.request = function (this: LockManager, name, callback) {
        if (name === 'strawberry:player-data-revision-v1') {(window as unknown as { deletionRequested: boolean }).deletionRequested = true;}
        return original.call(this, name, callback);
      };
    });
    await other.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await other.waitForFunction(() => (window as unknown as { deletionRequested?: boolean }).deletionRequested === true);
    expect(events).toEqual(['moderation-start']);
    release();
    await expect(other.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    expect(events).toEqual(['moderation-start', 'moderation-finish', 'delete']);
    expect(await other.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
  } finally {release(); await other.close();}
});
}

test('NG names and restricted users receive the real reason before starting without posting a score', async ({ page }) => {
  const state = await mockApi(page);
  for (const code of ['NAME_NOT_ALLOWED', 'PLAYER_RESTRICTED']) {
    state.sessionRejection = code;
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('名前確認');
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
    await expect(page.getByText('名前または公開ランキングへの参加を確認してください。', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeVisible();
    await expect(page.getByRole('button', { name: /選択肢[12]、/ })).toHaveCount(0);
  }
  expect(state.scoreRequests).toBe(0);
});

test('keyboard focus stays in ranking actions and returns after Escape', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: '確認対象の通報・ブロック' }).first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'ランキングの操作' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('report reasons can be selected and submitted with a keyboard', async ({ page }) => {
  const state = await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
  await page.getByRole('button', { name: '名前を通報', exact: true }).click();
  const first = page.getByRole('radio', { name: '攻撃的・差別的・性的な名前' });
  const personal = page.getByRole('radio', { name: '個人情報が含まれている' });
  const impersonation = page.getByRole('radio', { name: 'なりすまし' });
  await expect(first).toHaveAttribute('tabindex', '0');
  await expect(personal).toHaveAttribute('tabindex', '-1');
  await personal.focus();
  await page.keyboard.press('Space');
  await expect(personal).toBeChecked();
  await expect(personal).toHaveAttribute('tabindex', '0');
  expect(await personal.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe('3px');
  await page.keyboard.press('ArrowDown');
  await expect(impersonation).toBeFocused();
  await expect(impersonation).toBeChecked();
  await expect(page.getByRole('radiogroup', { name: '通報理由' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '通報を送信' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(impersonation).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
  expect(state.reports).toEqual([{ rankingId: 'target-score', reason: 'impersonation' }]);
});

test('keyboard focus stays in the report dialog while its controls are disabled', async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  let markStarted!: () => void;
  const held = new Promise<void>((resolve) => {release = resolve;});
  const started = new Promise<void>((resolve) => {markStarted = resolve;});
  await page.route(`${API}/ranking-reports`, async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    markStarted();
    await held;
    await route.fulfill({ headers, json: { id: 'receipt', status: 'received' } });
  });
  try {
    await page.goto('/');
    await page.getByRole('button', { name: '確認対象の通報・ブロック' }).first().click();
    await page.getByRole('button', { name: '名前を通報', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'ランキングの操作' });
    await page.getByRole('button', { name: '通報を送信' }).focus();
    await page.keyboard.press('Enter');
    await started;
    await expect(page.getByRole('button', { name: '送信中...' })).toBeDisabled();
    await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  } finally {release();}
  await expect(page.getByText('通報を受け付けました。運営が確認します。')).toBeVisible();
});
