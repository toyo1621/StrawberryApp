import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

export const setupRankingFixture = async (
  page: Page, scenario: 'published' | 'offline' | 'pending' | 'rejected',
  options: { failFirstReadAfterSave?: Promise<void>; beforeGameSession?: (count: number) => Promise<void>;
    beforeScore?: () => Promise<void> } = {},
) => {
  const state = { posts: 0, sessions: 0, entries: [] as Record<string, unknown>[] };
  let { failFirstReadAfterSave } = options;
  await page.route('http://127.0.0.1:43999/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'GET,POST,OPTIONS' };
    if (request.method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    const now = new Date();
    if (url.pathname === '/game-sessions') {
      state.sessions += 1;
      await options.beforeGameSession?.(state.sessions);
      if (scenario === 'offline') {await route.fulfill({ status: 503, headers, json: { error: 'offline' } }); return;}
      const params = request.postDataJSON() as Record<string, unknown>;
      await route.fulfill({ headers, json: { ...params, id: randomUUID(), startedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 900_000).toISOString() } });
    } else if (url.pathname === '/scores') {
      state.posts += 1;
      await options.beforeScore?.();
      if (scenario === 'pending') {
        await route.fulfill({ status: 503, headers: { ...headers, 'retry-after': '0' }, json: { error: 'offline' } });
        return;
      }
      if (scenario === 'rejected') {
        await route.fulfill({ status: 400, headers, json: { error: 'Game session was not found.' } });
        return;
      }
      const score = request.postDataJSON() as Record<string, unknown>;
      const entry = { id: score.submissionId, playerName: score.playerName, score: score.score, gameType: score.gameType,
        islandRegion: score.islandRegion, createdAt: now.toISOString(), publicRank: 1, isCurrentPlayer: true };
      state.entries.push(entry);
      await route.fulfill({ status: 201, headers, json: entry });
    } else {
      if (url.pathname === '/rankings' && state.posts > 0 && failFirstReadAfterSave) {
        const heldRead = failFirstReadAfterSave;
        failFirstReadAfterSave = undefined;
        await heldRead;
        await route.fulfill({ status: 403, headers, json: { error: 'unavailable' } });
        return;
      }
      const period = url.searchParams.get('period');
      if (period === 'daily') {await new Promise((resolve) => setTimeout(resolve, 600));}
      await route.fulfill({ headers, json: state.entries });
    }
  });
  return state;
};

export const startFlagRound = async (page: Page) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: '国旗モードを選択' }).click();
  await page.getByLabel('プレイヤー名').fill('Ranking QA');
  await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
  await expect(page.getByRole('button', { name: /選択肢[12]、/ })).toHaveCount(2);
};

export const completeFlagRound = async (page: Page) => {
  const question = page.getByText('の国旗はどっち？', { exact: true });
  const country = (await question.locator('..').locator(':scope > *').first().innerText()).trim();
  await page.getByRole('button', { name: `選択肢1、${country}の国旗`, exact: true })
    .or(page.getByRole('button', { name: `選択肢2、${country}の国旗`, exact: true })).click();
  await page.clock.fastForward(32_500);
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
};

export const finishFlagRound = async (page: Page) => {
  await startFlagRound(page);
  await completeFlagRound(page);
};

export const mockDeletedScores = async (page: Page, deleted: number, onDelete?: () => void) => {
  await page.route('http://127.0.0.1:43999/players/me/scores', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'DELETE,OPTIONS' };
    if (route.request().method() === 'OPTIONS') {await route.fulfill({ status: 204, headers }); return;}
    onDelete?.();
    await route.fulfill({ headers, json: { deleted } });
  });
};
