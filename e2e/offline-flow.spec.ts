import { expect, test } from '@playwright/test';

for (const mode of [
  { label: 'いちご', gameType: 'strawberry_rush', unit: '個' },
  { label: '島', gameType: 'island_rush', unit: '問' },
  { label: '国旗', gameType: 'flag_rush', unit: '問' },
  { label: '色', gameType: 'color_rush', unit: '問' },
] as const) {
  test(`${mode.label} can finish offline and retain its score in device history`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise offline game completion in WebKit.');
    await page.addInitScript(() => {Math.random = () => 0.5;});
    await page.clock.install();
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('完走テスト');
    await page.getByRole('button', { name: `${mode.label}モードを選択` }).click();
    await page.getByRole('button', { name: `${mode.label}モードでゲームを開始` }).click();
    const answers = page.getByRole('button', { name: /^選択肢[12]、/ });
    const score = page.getByText(/^スコア: \d+$/);
    await expect(answers).toHaveCount(2);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(answers.nth(attempt % 2)).toBeEnabled();
      await answers.nth(attempt % 2).click();
      if (!/スコア: 0$/.test(await score.innerText())) {break;}
      await page.clock.runFor(500);
    }
    await expect(score).toHaveText(/スコア: [1-9]\d*/);
    await page.clock.fastForward(120_000);
    if (mode.label === 'いちご') {
      for (const heading of ['記憶チャレンジ', '最終記憶チャレンジ']) {
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        await page.getByRole('button', { name: /^選択肢1、/ }).click();
        await page.clock.runFor(1_300);
      }
    }
    await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
    await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
    const key = `strawberry_player_history_v2_${mode.gameType}`;
    const stored = await page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) ?? '[]'), key) as { score: number; gameType: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0].gameType).toBe(mode.gameType);
    expect(stored[0].score).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'ホームに戻る' }).click();
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: `${mode.label}モードを選択` }).click();
    await page.getByRole('button', { name: `${mode.label}モードのスコア履歴を表示` }).click();
    await expect(page.getByLabel(new RegExp(`^${stored[0].score}${mode.unit}、`))).toBeVisible();
  });
}

test('rapid repeated memory answers save only one completed game', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise rapid memory answers in WebKit.');
  await page.addInitScript(() => {Math.random = () => 0.5;});
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('連打テスト');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢[12]、いちご$/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  await page.clock.fastForward(40_000);
  for (const heading of ['記憶チャレンジ', '最終記憶チャレンジ']) {
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^選択肢1、/ }).evaluate((element) => {
      (element as HTMLElement).click();
      (element as HTMLElement).click();
    });
    await page.clock.runFor(1_300);
  }
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
  await page.clock.runFor(1_000);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_history_v2_strawberry_rush') ?? '[]')) as unknown[];
  expect(history).toHaveLength(1);
});

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`strawberry feedback loads after starting and respects ${motion} motion`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise deferred feedback in WebKit.');
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript(() => {Math.random = () => 0.5;});
    await page.clock.install();
    let overlayRequested = false;
    page.on('request', (request) => {if (request.url().includes('StrawberryJuiceOverlay-')) {overlayRequested = true;}});
    await page.goto('/');
    expect(overlayRequested).toBe(false);
    await page.getByLabel('プレイヤー名').fill('演出テスト');
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
    await expect.poll(() => overlayRequested).toBe(true);
    await page.getByRole('button', { name: /^選択肢[12]、(?!いちご$)/ }).click();
    await expect(page.getByTestId('strawberry-juice')).toHaveCount(1);
    await page.clock.runFor(motion === 'reduce' ? 300 : 3_500);
    await expect(page.getByTestId('strawberry-juice')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^選択肢[12]、/ }).first()).toBeEnabled();
  });
}

test('leaving a strawberry game clears feedback on home and the next play', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {Math.random = () => 0.5;});
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('演出テスト');
  const start = page.getByRole('button', { name: 'いちごモードでゲームを開始' });
  const feedback = page.getByTestId('strawberry-juice');
  await start.click();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 500)));
  await page.getByRole('button', { name: /^選択肢[12]、(?!いちご$)/ }).click();
  await expect(feedback).toBeAttached();
  await page.clock.runFor(120);
  await expect(feedback).toBeVisible();
  await page.getByRole('button', { name: 'ゲームをやめてホームに戻る' }).click();
  await expect(start).toBeVisible();
  await expect(feedback).toHaveCount(0);
  await start.click();
  await expect(page.getByText('スコア: 0', { exact: true })).toBeVisible();
  await expect(feedback).toHaveCount(0);
});

test('strawberry remains playable when the optional feedback file is unavailable', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise optional feedback failure in WebKit.');
  await page.addInitScript(() => {Math.random = () => 0.5;});
  await page.clock.install();
  await page.route('**/StrawberryJuiceOverlay-*.js', (route) => route.abort());
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('演出テスト');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢[12]、(?!いちご$)/ }).click();
  await page.clock.runFor(500);
  await expect(page.getByRole('button', { name: /^選択肢[12]、/ }).first()).toBeEnabled();
  await expect(page.getByText('アプリで予期しないエラーが発生しました。')).toHaveCount(0);
  await page.getByRole('button', { name: /^選択肢[12]、いちご$/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
});

test('delayed strawberry feedback still respects reduced motion', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise delayed feedback in WebKit.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {Math.random = () => 0.5;});
  await page.clock.install();
  let release = () => {};
  const held = new Promise<void>((resolve) => {release = resolve;});
  await page.route('**/StrawberryJuiceOverlay-*.js', async (route) => {await held; await route.continue();});
  try {
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('演出テスト');
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
    await page.getByRole('button', { name: /^選択肢[12]、(?!いちご$)/ }).click();
    release();
    await expect(page.getByTestId('strawberry-juice')).toHaveCount(1);
    await page.clock.runFor(300);
    await expect(page.getByTestId('strawberry-juice')).toHaveCount(0);
  } finally {release();}
});
