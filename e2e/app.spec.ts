import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const expectNoAccessibilityViolations = async (page: Page) => {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
};

test('home and policy screens have no detectable accessibility violations', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{
      id: 'e2e-ranking-entry',
      playerName: 'ランキングテスト',
      score: 12,
      gameType: 'strawberry_rush',
      createdAt: '2026-07-20T00:00:00.000Z',
    }]));
  });
  await page.goto('/');
  await expect(page.getByText('つめチャレ！', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeVisible();
  await expect(page.getByText('ランキングテスト')).toBeVisible();
  await expect(page.getByText('最新のランキングを取得できないため、保存済みの公開ランキングを表示しています。')).toBeVisible();

  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.getByRole('main')).toBeVisible();
  const all = page.getByRole('button', { name: '全体ランキング' });
  const daily = page.getByRole('button', { name: '日別ランキング' });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  if (browserName === 'webkit') {
    await daily.focus();
  } else {
    await all.focus();
    await page.keyboard.press('Tab');
  }
  await expect(daily).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(daily).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'いちごモードを選択' })).toHaveAttribute('aria-pressed', 'true');
  await expectNoAccessibilityViolations(page);

  await page.getByRole('button', { name: 'ルールを開く' }).click();
  await expect(page.getByRole('heading', { name: 'ゲームルール' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: '前の画面に戻る' }).click();

  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プライバシーポリシーを開く' }).click();
  await expect(page.getByRole('heading', { name: 'プライバシーポリシー' })).toBeVisible();
  await expect(page.getByText(/他の人の端末に保存されたランキングは遠隔では消せません/)).toBeVisible();

  await expectNoAccessibilityViolations(page);

  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await expect(page.getByRole('heading', { name: 'マイページ' })).toBeVisible();
  await page.getByRole('button', { name: '利用規約を開く' }).click();
  await expect(page.getByRole('heading', { name: '利用規約' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

test('an unavailable leaderboard is not presented as an empty public ranking', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
  await expect(page.getByText('表示できるランキングがありません。')).toHaveCount(0);
});

test('long names wrap without covering the score or moderation button in dark mode', async ({ page }) => {
  const playerName = 'ランキング表示名テスト中';
  await page.addInitScript((playerName) => {
    localStorage.setItem('app_settings', JSON.stringify({ darkMode: true, hapticsEnabled: false, onlineRankingsEnabled: true }));
    localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{
      id: 'cached-all-time', playerName, score: 123, gameType: 'strawberry_rush',
      createdAt: new Date().toISOString(), publicRank: 19,
    }]));
  }, playerName);
  await page.goto('/');
  const row = page.getByRole('group', { name: `19位、${playerName}、123個` });
  const name = row.getByText(playerName, { exact: true });
  await expect(name).toBeVisible();
  const action = page.getByRole('button', { name: `${playerName}の通報・ブロック` });
  await action.scrollIntoViewIfNeeded();
  const score = row.getByText('123 個');
  const [a, b, c] = await Promise.all([name.boundingBox(), score.boundingBox(), action.boundingBox()]);
  expect(await name.evaluate((node) => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  expect(a!.x + a!.width <= b!.x || a!.y + a!.height <= b!.y).toBe(true);
  expect(b!.x + b!.width).toBeLessThanOrEqual(c!.x + 1);
  expect(Math.min(c!.width, c!.height)).toBeGreaterThanOrEqual(44);
  await expectNoAccessibilityViolations(page);
});

test('an offline period leaderboard never reuses an all-time rank', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([{
      id: 'cached-all-time', playerName: '保存済み記録', score: 12, gameType: 'strawberry_rush',
      createdAt: new Date().toISOString(), publicRank: 19,
    }]));
  });
  await page.goto('/');
  await expect(page.getByLabel('19位、保存済み記録、12個')).toBeVisible();
  for (const period of ['日別', '週別', '月別']) {
    await page.getByRole('button', { name: `${period}ランキング` }).click();
    await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
    await expect(page.getByText('保存済み記録')).toHaveCount(0);
  }
  await page.getByRole('button', { name: '全体ランキング' }).click();
  await expect(page.getByLabel('19位、保存済み記録、12個')).toBeVisible();
});

test('a wrong-region cached leaderboard is not displayed while offline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise existing regional cache protection in WebKit.');
  const key = 'public_v3_island_game_rankings_shikoku';
  await page.addInitScript((storageKey) => {
    localStorage.setItem(storageKey, JSON.stringify([{ id: 'wrong-region', playerName: '関東の記録', score: 9,
      gameType: 'island_rush', islandRegion: 'kanto', createdAt: '2026-01-01T00:00:00.000Z', isCurrentPlayer: true }]));
  }, key);
  await page.goto('/');
  const original = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await page.getByRole('button', { name: /^四国を出題エリアに選択/ }).click();
  await expect(page.getByText('現在ランキングを取得できません。ゲームは遊べます。')).toBeVisible();
  await expect(page.getByText('関東の記録', { exact: true })).toHaveCount(0);
  expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe(original);
});

test('the primary game action appears before secondary actions and the leaderboard without initial scrolling', async ({ page }) => {
  await page.goto('/');
  const startButton = page.getByRole('button', { name: 'いちごモードでゲームを開始' });
  const leaderboard = page.getByRole('heading', { name: 'ランキング' });
  const rulesButton = page.getByRole('button', { name: 'ゲームルールを開く' });
  await expect(startButton).toBeVisible();
  await expect(leaderboard).toBeVisible();

  const layout = await page.evaluate(() => {
    const start = document.querySelector('[aria-label="いちごモードでゲームを開始"]');
    const ranking = [...document.querySelectorAll('[role="heading"]')]
      .find((element) => element.textContent === 'ランキング');
    const rules = document.querySelector('[aria-label="ゲームルールを開く"]');
    const startBox = start?.getBoundingClientRect();
    const rankingBox = ranking?.getBoundingClientRect();
    const rulesBox = rules?.getBoundingClientRect();
    return {
      scrollY: window.scrollY,
      startBottom: startBox?.bottom ?? Number.POSITIVE_INFINITY,
      startTop: startBox?.top ?? Number.POSITIVE_INFINITY,
      startRight: startBox?.right ?? Number.POSITIVE_INFINITY,
      rankingLeft: rankingBox?.left ?? Number.NEGATIVE_INFINITY,
      startBeforeRanking: Boolean(start && ranking && start.compareDocumentPosition(ranking) & Node.DOCUMENT_POSITION_FOLLOWING),
      stageWidth: document.querySelector('[data-testid="game-viewport"]')?.getBoundingClientRect().width ?? 0,
      rankingTop: rankingBox?.top ?? Number.NEGATIVE_INFINITY,
      rulesTop: rulesBox?.top ?? Number.NEGATIVE_INFINITY,
      viewportHeight: window.innerHeight,
    };
  });

  expect(layout.scrollY).toBe(0);
  expect(layout.startBeforeRanking).toBe(true);
  if (layout.stageWidth >= 760) {
    expect(layout.startRight).toBeLessThan(layout.rankingLeft);
    await expect(leaderboard).toBeInViewport();
  } else {
    expect(layout.startBottom).toBeLessThan(layout.rankingTop);
  }
  expect(layout.startTop).toBeLessThan(layout.rulesTop);
  expect(layout.startBottom).toBeLessThanOrEqual(layout.viewportHeight);
  await expect(rulesButton).toBeVisible();
});

test('name length follows normalized code points and Enter during composition never submits', async ({ page }) => {
  await page.goto('/');
  const name = page.getByRole('textbox', { name: 'プレイヤー名' });
  await name.fill('  は\u3099なな🍓  ');
  await expect(page.getByText('4 / 12文字', { exact: true })).toBeVisible();
  await name.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true });
  await expect(name).toBeFocused();
  await name.fill('あ'.repeat(13));
  await name.press('Enter');
  await expect(name).toHaveAccessibleDescription(/プレイヤー名は12文字までです。$/);
  await expect(name).toBeFocused();
  await expect(name).toHaveCSS('outline-width', '2px');
  await name.fill('あ'.repeat(12));
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await name.press('Enter');
  await expect(page.getByRole('region', { name: 'いちごモードのプレイ画面' })).toBeFocused();
});

test('the player-name privacy explanation follows ranking settings across tabs', async ({ page, context }, testInfo) => {
  test.skip(!['desktop-webkit', 'desktop-chromium', 'desktop-firefox'].includes(testInfo.project.name),
    'Exercise shared settings and name privacy in desktop browser engines.');
  await page.goto('/');
  const name = page.getByRole('textbox', { name: 'プレイヤー名' });
  await expect(page.getByText('ランキング参加時に名前が公開されます。')).toBeVisible();
  await expect(name).toHaveAccessibleDescription('ランキング参加時に名前が公開されます。');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('ランキング参加時に名前が公開されます。 プレイヤー名を入力してください。');
  await name.fill('名前');
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await expect(name).toHaveAccessibleDescription('ランキング参加時に名前が公開されます。');
  const other = await context.newPage();
  try {
    await other.goto('/');
    await other.getByRole('button', { name: 'マイページを開く' }).click();
    await other.getByRole('button', { name: '設定を開く' }).click();
    const toggle = other.getByLabel('オンラインランキングへ参加');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByText('このプレイの名前は公開されません。')).toBeVisible();
    await expect(name).toHaveAccessibleDescription('このプレイの名前は公開されません。');
    await expect(page.getByText('ランキング参加時に名前が公開されます。')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(page.getByText('ランキング参加時に名前が公開されます。')).toBeVisible();
    await expect(name).toHaveAccessibleDescription('ランキング参加時に名前が公開されます。');
    await expect(page.getByText('このプレイの名前は公開されません。')).toHaveCount(0);
  } finally {await other.close();}
});

test('my page explains name publication and associates validation errors with the input', async ({ page }, testInfo) => {
  test.skip(!['desktop-webkit', 'desktop-chromium', 'desktop-firefox'].includes(testInfo.project.name),
    'Exercise name editing across desktop browser engines.');
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  const name = page.getByRole('textbox', { name: 'プレイヤー名' });
  const caption = '今後のランキング参加時に公開されます。過去の記録の名前は変わりません。';
  await expect(name).toHaveAccessibleDescription(caption);
  await name.fill('');
  await page.getByRole('button', { name: 'プレイヤー名を保存' }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription(`${caption} プレイヤー名を入力してください。`);
  await name.fill('新しい名前');
  await expect(name).toHaveAttribute('aria-invalid', 'false');
  await expect(name).toHaveAccessibleDescription(caption);
  await expect(page.getByText('プレイヤー名を入力してください。')).toHaveCount(0);
  await page.getByRole('button', { name: 'プレイヤー名を保存' }).click();
  await expect(page.getByText('プレイヤー名を保存しました。')).toBeVisible();
});

test('settings switches expose their effects and have accessible touch targets', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  const ranking = page.getByRole('switch', { name: 'オンラインランキングへ参加' });
  await expect(ranking).toHaveAccessibleDescription('オフ時は新規送信を停止。送信待ちを解除し、公開済みの記録は残します。');
  await expect(page.getByRole('switch', { name: 'ダークモード' })).toHaveAccessibleDescription('画面を暗いテーマに変更します');
  await expect(page.getByRole('switch', { name: '振動フィードバック' })).toHaveAccessibleDescription('正誤を振動で知らせます');
  for (const control of await page.getByRole('switch').all()) {
    const box = (await control.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    const original = await control.isChecked();
    for (const expected of [original, !original]) {
      await expect(control).toBeEnabled();
      expect(await control.isChecked()).toBe(expected);
      const contrast = await control.evaluate((element) => {
        const track = element.querySelector('[aria-hidden="true"]')!;
        const thumb = track.firstElementChild!;
        const luminance = (color: string) => {
          const channels = color.match(/\d+/g)!.slice(0, 3).map((channel) => Number(channel) / 255)
            .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
          return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
        };
        const values = [luminance(getComputedStyle(track).backgroundColor), luminance(getComputedStyle(thumb).backgroundColor)].sort((a, b) => b - a);
        return (values[0] + 0.05) / (values[1] + 0.05);
      });
      expect(contrast).toBeGreaterThanOrEqual(3);
      await control.click();
      if (expected) {await expect(control).not.toBeChecked();} else {await expect(control).toBeChecked();}
    }
  }
  await ranking.focus();
  await ranking.press('Space');
  await expect(ranking).not.toBeChecked();
  await ranking.press('Space');
  await expect(ranking).toBeChecked();
  await ranking.press('Enter');
  await expect(ranking).not.toBeChecked();
  await ranking.press('Enter');
  await expect(ranking).toBeChecked();
});

test('island regions use a stable three-column grid without horizontal overflow', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '島モードを選択' }).click();
  const regions = page.getByRole('button', { name: /を出題エリアに選択、\d+島/ });
  await expect(regions).toHaveCount(9);

  const boxes = await Promise.all((await regions.all()).slice(0, 4).map((region) => region.boundingBox()));
  expect(boxes.every(Boolean)).toBe(true);
  expect(Math.abs((boxes[0]?.y ?? 0) - (boxes[2]?.y ?? 1))).toBeLessThan(2);
  expect((boxes[3]?.y ?? 0)).toBeGreaterThan((boxes[0]?.y ?? Number.POSITIVE_INFINITY));
  expect(await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  )).toBe(false);
});

test('a player can start and answer every mode without page errors or external flag requests', async ({ page }) => {
  const externalFlagRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname === 'cdn.jsdelivr.net') {
      externalFlagRequests.push(request.url());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const modes = [
    { label: 'いちご', title: 'いちごつめ！' },
    { label: '島', title: '島つめ！' },
    { label: '国旗', title: '国旗つめ！' },
    { label: '色', title: '色つめ！' },
  ];

  for (const mode of modes) {
    await page.goto('/');
    expect(new URL(page.url()).pathname).toBe('/StrawberryApp/');
    await page.getByLabel('プレイヤー名').fill('E2Eプレイヤー');
    await page.getByRole('button', { name: `${mode.label}モードを選択` }).click();
    await expect(page.getByRole('button', { name: `${mode.label}モードを選択` })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: `${mode.label}モードでゲームを開始` }).click();

    const choices = page.getByRole('button', { name: /選択肢[12]、/ });
    await expect(choices).toHaveCount(2);
    if (mode.label !== 'いちご') {
      const question = page.getByRole('region', { name: /モードのプレイ画面/ })
        .getByRole('status');
      await expect(question).toHaveAttribute('aria-live', 'polite');
      await expect(question).toHaveText(mode.label === '色' ? /\S/ : /はどっち？/);
      await expect(question).not.toContainText(/スコア:|時間:/);
    }
    await expect(page.getByRole('progressbar', { name: '残り時間' })).toHaveAttribute('aria-valuetext', /残り\d+\.\d秒/);
    await expectNoAccessibilityViolations(page);
    expect(await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    )).toBe(false);
    await choices.first().click();
    const exitButton = page.getByRole('button', { name: 'ゲームをやめてホームに戻る' });
    const exitBox = await exitButton.boundingBox();
    expect(exitBox?.height).toBeGreaterThanOrEqual(44);
    await exitButton.click();
    await expect(page.getByRole('heading', { name: mode.title })).toBeVisible();
  }

  expect(externalFlagRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('a haptic failure does not interrupt answers in any game mode', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise unavailable haptics in WebKit.');
  await page.addInitScript(() => {
    Math.random = () => 0.5;
    (window as unknown as { hapticCalls: number }).hapticCalls = 0;
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => {
      (window as unknown as { hapticCalls: number }).hapticCalls += 1;
      throw new Error('haptics unavailable');
    } });
    (window as unknown as { hapticFailures: number }).hapticFailures = 0;
    window.addEventListener('unhandledrejection', (event) => {
      (window as unknown as { hapticFailures: number }).hapticFailures += 1;
      event.preventDefault();
    });
  });
  for (const mode of ['いちご', '島', '色', '国旗']) {
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Haptics QA');
    await page.getByRole('button', { name: `${mode}モードを選択` }).click();
    await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).click();
    const choices = page.getByRole('button', { name: /^選択肢[12]、/ });
    await expect(choices).toHaveCount(2);
    await expect(choices.first()).toBeEnabled();
    await choices.first().click();
    await expect(choices.last()).toBeEnabled();
    await choices.last().click();
    await expect(choices.first()).toBeEnabled();
    await expect(page.getByText(/^スコア:/)).not.toHaveText('スコア: 0');
    expect(await page.evaluate(() => (window as unknown as { hapticCalls: number }).hapticCalls)).toBe(2);
    expect(await page.evaluate(() => (window as unknown as { hapticFailures: number }).hapticFailures)).toBe(0);
  }
});

test('all game modes respect the disabled haptics setting', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the haptics preference in WebKit.');
  await page.addInitScript(() => {
    localStorage.setItem('app_settings', JSON.stringify({ darkMode: false, hapticsEnabled: false, onlineRankingsEnabled: false }));
    (window as unknown as { hapticCalls: number }).hapticCalls = 0;
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => {
      (window as unknown as { hapticCalls: number }).hapticCalls += 1;
      return true;
    } });
  });
  for (const mode of ['いちご', '島', '色', '国旗']) {
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Haptics QA');
    await page.getByRole('button', { name: `${mode}モードを選択` }).click();
    await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).click();
    const choices = page.getByRole('button', { name: /^選択肢[12]、/ });
    await expect(choices.first()).toBeEnabled();
    await choices.first().click();
    await expect(choices.last()).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as { hapticCalls: number }).hapticCalls)).toBe(0);
  }
});

test('wall clock changes during play do not end or extend the game', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise wall clock changes in WebKit.');
  await page.addInitScript(() => {
    const originalNow = Date.now.bind(Date);
    (window as unknown as { clockOffset: number }).clockOffset = 0;
    Date.now = () => originalNow() + (window as unknown as { clockOffset: number }).clockOffset;
  });
  for (const mode of ['いちご', '島', '色', '国旗']) {
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('時計テスト');
    await page.getByRole('button', { name: `${mode}モードを選択` }).click();
    await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).click();
    const timer = page.getByRole('progressbar', { name: '残り時間' });
    for (const offset of [3_600_000, -3_600_000]) {
      await page.evaluate((value) => { (window as unknown as { clockOffset: number }).clockOffset = value; }, offset);
      await page.waitForTimeout(250);
      const remaining = Number((await timer.getAttribute('aria-valuetext'))?.match(/[\d.]+/)?.[0]);
      expect(remaining).toBeGreaterThan(20);
      expect(remaining).toBeLessThanOrEqual(30);
      await expect(page.getByRole('button', { name: /^選択肢[12]、/ })).toHaveCount(2);
    }
  }
});

test('suspended time counts once when a game returns to the foreground', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise suspension in WebKit.');
  await page.addInitScript(() => {
    const originalDateNow = Date.now.bind(Date);
    const originalElapsedNow = performance.now.bind(performance);
    const clock = { wall: 0, elapsed: 0, visibility: 'visible' };
    (window as unknown as { testClock: typeof clock }).testClock = clock;
    Date.now = () => originalDateNow() + clock.wall;
    Object.defineProperty(performance, 'now', { configurable: true, value: () => originalElapsedNow() + clock.elapsed });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => clock.visibility });
  });
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('復帰テスト');
  await page.getByRole('button', { name: '国旗モードを選択' }).click();
  await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
  const timer = page.getByRole('progressbar', { name: '残り時間' });
  await expect(timer).toBeVisible();
  const resume = async (wall: number, elapsed: number) => page.evaluate(({ wall, elapsed }) => {
    const clock = (window as unknown as { testClock: { wall: number; elapsed: number; visibility: string } }).testClock;
    clock.visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    clock.wall = wall;
    clock.elapsed = elapsed;
    clock.visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  }, { wall, elapsed });
  const remaining = async () => Number((await timer.getAttribute('aria-valuetext'))?.match(/[\d.]+/)?.[0]);

  await resume(10_000, 0);
  expect(await remaining()).toBeGreaterThan(18);
  expect(await remaining()).toBeLessThanOrEqual(20);
  await resume(20_000, 10_000);
  expect(await remaining()).toBeGreaterThan(8);
  expect(await remaining()).toBeLessThanOrEqual(10);
  await resume(40_000, 10_000);
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  await expect(page.getByLabel('今回のスコアは0問です')).toBeVisible();
});

test('low-time notice and fever clear after a bonus without replacing the current question', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {Math.random = () => 0;});
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('ボーナス確認');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  const cake = page.getByRole('button', { name: /^選択肢1、ホールケーキ/ });
  await expect(cake).toBeEnabled();
  await cake.focus();
  const warning = page.getByText('残り10秒以下');
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward(21_000);
  await expect(warning).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByText(/特別アイテム出現率/)).toBeVisible();
  await expect(cake).toBeFocused();
  await cake.press('Enter');
  await expect(page.getByText('スコア: 5')).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(page.getByText(/特別アイテム出現率/)).toHaveCount(0);
});

test('a stale answer cannot extend an expired game while the interval is delayed', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('締切テスト');
  await page.getByRole('button', { name: '国旗モードを選択' }).click();
  await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();
  await expect(page.getByRole('button', { name: /^選択肢[12]、/ })).toHaveCount(2);
  const country = (await page.getByText('の国旗はどっち？', { exact: true })
    .locator('..').locator(':scope > *').first().innerText()).trim();
  const answer = page.getByRole('button', { name: `選択肢1、${country}の国旗`, exact: true })
    .or(page.getByRole('button', { name: `選択肢2、${country}の国旗`, exact: true }));
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await page.evaluate(() => {
    const now = performance.now.bind(performance);
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now() + 30_050 });
  });
  await expect(answer).toBeEnabled();
  await answer.dispatchEvent('click');
  await expect(answer).toHaveCount(0);
  await page.clock.resume();
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  await expect(page.getByLabel('今回のスコアは0問です')).toBeVisible();
});

for (const [mode, unit] of [['いちご', '個'], ['島', '問'], ['色', '問']] as const) {
test(`${mode} rejects a correct answer after a delayed timer expires`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise each remaining mode in WebKit.');
  await page.addInitScript(() => {Math.random = () => 0.99;});
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('締切テスト');
  await page.getByRole('button', { name: `${mode}モードを選択` }).click();
  await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).click();
  const answer = page.getByRole('button', { name: /^選択肢2、/ });
  await expect(answer).toBeEnabled();
  const distractor = mode === 'いちご'
    ? (await page.getByRole('button', { name: /^選択肢1、/ }).getAttribute('aria-label'))!.split('、')[1]
    : null;
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await page.evaluate(() => {
    const now = performance.now.bind(performance);
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now() + 30_050 });
  });
  await expect(answer).toBeEnabled();
  await answer.dispatchEvent('click');
  await page.clock.resume();
  if (distractor) {
    for (const title of ['記憶チャレンジ', '最終記憶チャレンジ']) {
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      const options = await page.getByRole('button', { name: /^選択肢[1-4]、/ }).all();
      for (const option of options) {
        if (!(await option.getAttribute('aria-label'))!.endsWith(`、${distractor}`)) {await option.click(); break;}
      }
      await page.clock.fastForward(1_300);
    }
  }
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  await expect(page.getByLabel(`今回のスコアは0${unit}です`)).toBeVisible();
});
}

test('island mode filters all 415 islands by the selected area', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '島モードを選択' }).click();

  const nationwide = page.getByRole('button', { name: '日本全国を出題エリアに選択、415島' });
  const kyushuNorth = page.getByRole('button', { name: '九州北部を出題エリアに選択、90島' });
  const kyushuSouth = page.getByRole('button', { name: '九州南部を出題エリアに選択、59島' });
  await expect(nationwide).toHaveAttribute('aria-pressed', 'true');
  await expect(kyushuNorth).toHaveAttribute('aria-pressed', 'false');
  await expect(kyushuSouth).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(
    () => performance.getEntriesByType('resource').filter((entry) => entry.name.includes('.svg')).length,
  )).toBe(0);

  await kyushuNorth.click();
  await expect(kyushuNorth).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('プレイヤー名').fill('島地域テスト');
  await page.getByRole('button', { name: '島モードでゲームを開始' }).click();

  await expect(page.getByText('九州北部・90島')).toBeVisible();
  await expect(page.getByText(/（(?:福岡県|佐賀県|長崎県)）/)).toBeVisible();
  const choices = page.getByRole('button', { name: /選択肢[12]、/ });
  await expect(choices).toHaveCount(2);
  for (const choice of await choices.all()) {
    const image = choice.locator('img');
    await expect(image).toHaveCount(1);
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  }
  expect(await page.evaluate(
    () => performance.getEntriesByType('resource').filter((entry) => entry.name.includes('.svg')).length,
  )).toBe(2);

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(hasHorizontalOverflow).toBe(false);

  const exitGame = page.getByRole('button', { name: 'ゲームをやめてホームに戻る' });
  await exitGame.click();
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
  await exitGame.click();
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await expect(kyushuNorth).toHaveAttribute('aria-pressed', 'true');
});

test('island rankings follow the selected nationwide and split Kyushu scope', async ({ page }) => {
  await page.addInitScript(() => {
    const entry = (id: string, playerName: string, score: number, islandRegion: string) => ({
      id,
      playerName,
      score,
      gameType: 'island_rush',
      islandRegion,
      createdAt: '2026-07-21T00:00:00.000Z',
    });
    window.localStorage.setItem(
      'public_v3_island_game_rankings',
      JSON.stringify([entry('island-all', '全国ランキング選手', 10, 'all')]),
    );
    window.localStorage.setItem(
      'public_v3_island_game_rankings_kyushu_north',
      JSON.stringify([entry('island-kyushu-north', '九州北部ランキング選手', 8, 'kyushu_north')]),
    );
    window.localStorage.setItem(
      'public_v3_island_game_rankings_kyushu_south',
      JSON.stringify([entry('island-kyushu-south', '九州南部ランキング選手', 6, 'kyushu_south')]),
    );
  });

  await page.goto('/');
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await expect(page.getByRole('heading', { name: '日本全国ランキング' })).toBeVisible();
  await expect(page.getByText('全国ランキング選手')).toBeVisible();

  await page.getByRole('button', { name: '九州北部を出題エリアに選択、90島' }).click();
  await expect(page.getByRole('heading', { name: '九州北部ランキング' })).toBeVisible();
  await expect(page.getByText('九州北部ランキング選手')).toBeVisible();
  await expect(page.getByText('全国ランキング選手')).toHaveCount(0);

  await page.getByRole('button', { name: '九州南部を出題エリアに選択、59島' }).click();
  await expect(page.getByRole('heading', { name: '九州南部ランキング' })).toBeVisible();
  await expect(page.getByText('九州南部ランキング選手')).toBeVisible();
  await expect(page.getByText('九州北部ランキング選手')).toHaveCount(0);
});

test('offline rankings preserve same-name owners and identify only the current-player best', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('public_v3_strawberry_game_rankings', JSON.stringify([
      {
        id: 'same-name-owner',
        playerName: '同名選手',
        score: 12,
        gameType: 'strawberry_rush',
        islandRegion: 'all',
        createdAt: '2026-07-22T00:00:00.000Z',
      },
      {
        id: 'current-player-old',
        playerName: '以前の名前',
        score: 5,
        gameType: 'strawberry_rush',
        islandRegion: 'all',
        createdAt: '2026-07-22T00:01:00.000Z',
        isCurrentPlayer: true,
      },
      {
        id: 'current-player-best',
        playerName: '同名選手',
        score: 10,
        gameType: 'strawberry_rush',
        islandRegion: 'all',
        createdAt: '2026-07-22T00:02:00.000Z',
        isCurrentPlayer: true,
      },
    ]));
  });

  await page.goto('/');
  await expect(page.getByText('同名選手')).toHaveCount(2);
  await expect(page.getByText('以前の名前')).toHaveCount(0);
  await expect(page.getByText('あなた', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel(/2位、同名選手、10個、あなたの記録/)).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

test('the primary flow can start with keyboard activation and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('キーボード利用者');
  const startButton = page.getByRole('button', { name: 'いちごモードでゲームを開始' });
  await startButton.focus();
  await expect(startButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'いちごモードのプレイ画面' })).toBeFocused();
  await expect(page.getByRole('progressbar', { name: '残り時間' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

test('keyboard focus follows navigation and returns when the delete dialog closes', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'いちごつめ！' })).not.toBeFocused();
  await page.getByRole('button', { name: 'マイページを開く' }).focus();
  await page.keyboard.press('Enter');
  const profile = page.getByRole('heading', { name: 'マイページ' });
  await expect(profile).toBeFocused();

  const trigger = page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'プレイヤーデータの削除確認' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  const cancel = page.getByRole('button', { name: 'データ削除をキャンセル' });
  const confirm = page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' });
  await cancel.focus();
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.getByRole('button', { name: '設定を開く' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeFocused();
  await page.getByRole('button', { name: '前の画面に戻る' }).focus();
  await page.keyboard.press('Enter');
  await expect(profile).toBeFocused();
});

test('settings and all-mode score history are reachable', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('設定テスト');
  await page.getByRole('button', { name: 'マイページを開く' }).click();

  await page.getByRole('button', { name: '設定を開く' }).click();
  const darkMode = page.getByLabel('ダークモード');
  const onlineRankings = page.getByLabel('オンラインランキングへ参加');
  await darkMode.click();
  await expect(darkMode).toBeChecked();
  await onlineRankings.click();
  await expect(onlineRankings).not.toBeChecked();
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: '前の画面に戻る' }).click();

  await expect(page.getByRole('heading', { name: 'マイページ' })).toBeVisible();
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await expect(page.getByRole('button', { name: '色モードのスコア履歴を表示' })).toBeVisible();
  await expectNoAccessibilityViolations(page);

  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await expect(page.getByRole('alert')).toContainText('この操作は元に戻せません');
  await expect(page.getByText('削除後、オンラインランキングの設定は初期値のオンに戻ります。')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  const deleteButton = page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' });
  const deleteBox = await deleteButton.boundingBox();
  expect(deleteBox?.height).toBeGreaterThanOrEqual(44);

  await page.getByRole('button', { name: 'データ削除をキャンセル' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await expect(page.getByText('オンラインランキングはオフです。スコアはこの端末だけに保存されます。')).toBeVisible();
  await page.getByLabel('プレイヤー名').fill('ダークテスト');
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
  await expectNoAccessibilityViolations(page);
});

test('damaged pending data is preserved and can be explicitly discarded', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged pending data in WebKit.');
  await page.addInitScript(() => {
    localStorage.setItem('strawberry_pending_scores_v1', '{');
  });
  await page.goto('/');
  await expect(page.getByText('送信待ちデータを読み込めません。設定でオンラインランキングをオフにすると解除できます。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBe('{');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await page.getByLabel('オンラインランキングへ参加').click();
  await expect(page.getByLabel('オンラインランキングへ参加')).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBeNull();
  await page.getByRole('button', { name: '前の画面に戻る' }).click();
  await page.getByRole('button', { name: 'ホームに戻る' }).click();
  await expect(page.getByText('読み取れなかった公開送信待ちを解除しました。端末履歴は削除していません。')).toBeVisible();
  await expect(page.getByText('送信待ちデータを読み込めません。設定でオンラインランキングをオフにすると解除できます。')).toHaveCount(0);
});

test('damaged private history is reported without overwriting it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged history in WebKit.');
  await page.addInitScript(() => {
    localStorage.setItem('player_name', '履歴テスト');
    localStorage.setItem('strawberry_player_history_v2_strawberry_rush', '{');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  await expect(page.getByText('端末のスコア履歴を読み込めません。保存データは変更せず保持しています。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_strawberry_rush'))).toBe('{');
});

test('local score history remains available when the saved player name is missing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise name-independent local history in WebKit.');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    localStorage.setItem('strawberry_player_history_v2_strawberry_rush', JSON.stringify([{
      id: 'local-score-without-name', playerName: '以前の名前', score: 7, gameType: 'strawberry_rush',
      islandRegion: 'all', createdAt: '2026-11-25T10:00:00.000Z',
    }]));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await expect(page.getByRole('textbox', { name: 'プレイヤー名' })).toHaveValue('');
  const history = page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' });
  await expect(history).toBeEnabled();
  await history.click();
  await expect(page.getByLabel(/^7個、/)).toBeVisible();
  const notice = page.getByText('端末に保存された履歴です。');
  await expect(notice).toBeVisible();
  const [noticeBox, frameBox] = await Promise.all([notice.boundingBox(), notice.locator('..').boundingBox()]);
  expect(noticeBox!.x).toBeGreaterThan(frameBox!.x);
  expect(noticeBox!.y).toBeGreaterThan(frameBox!.y);
  expect(await notice.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingLeft))).toBeGreaterThanOrEqual(12);
  expect(await notice.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingTop))).toBeGreaterThanOrEqual(10);
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBeNull();
});

for (const invalidField of ['region', 'score', 'timestamp'] as const) {
test(`a pending score with an invalid ${invalidField} shows an error without changing the record`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged pending score protection in WebKit.');
  await page.addInitScript((field) => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem('strawberry_pending_scores_v1', JSON.stringify([{ submissionId: 'invalid-pending-score',
      playerName: '記録', score: field === 'score' ? -1 : 1, gameType: 'island_rush',
      islandRegion: field === 'region' ? 'shikokuu' : 'shikoku', durationMs: 30_000,
      createdAt: field === 'timestamp' ? 'invalid-date' : new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      gameSessionExpiresAt: new Date(Date.now() + 600_000).toISOString() }]));
  }, invalidField);
  await page.goto('/');
  const original = await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'));
  await expect(page.getByText('送信待ちデータを読み込めません。設定でオンラインランキングをオフにすると解除できます。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_pending_scores_v1'))).toBe(original);
});
}

test('duplicate pending submission IDs show an error without deleting either score', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise duplicate pending score protection in WebKit.');
  const key = 'strawberry_pending_scores_v1';
  await page.addInitScript((storageKey) => {
    localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    localStorage.setItem(storageKey, JSON.stringify([1, 2].map((score) => ({ submissionId: 'duplicate-pending-score',
      playerName: '記録', score, gameType: 'island_rush', islandRegion: 'shikoku', durationMs: 30_000,
      createdAt: new Date().toISOString(), gameSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }))));
  }, key);
  await page.goto('/');
  const original = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  await expect(page.getByText('送信待ちデータを読み込めません。設定でオンラインランキングをオフにすると解除できます。')).toBeVisible();
  expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe(original);
});

for (const invalidId of ['duplicate', 'blank'] as const) {
test(`${invalidId} history IDs show an error while preserving stored records`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise history ID protection in WebKit.');
  const key = 'strawberry_player_history_v2_strawberry_rush';
  await page.addInitScript(({ storageKey, invalid }) => {
    localStorage.setItem(storageKey, JSON.stringify([1, 2].map((score) => ({ id: invalid === 'blank' && score === 2 ? ' ' : 'duplicate-id', playerName: '履歴',
      score, gameType: 'strawberry_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z' }))));
  }, { storageKey: key, invalid: invalidId });
  await page.goto('/');
  const original = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  await expect(page.getByText('端末のスコア履歴を読み込めません。保存データは変更せず保持しています。')).toBeVisible();
  expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe(original);
});
}

test('a wrong-mode private history shows an error without changing the stored record', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise existing private history scope protection in WebKit.');
  const key = 'strawberry_player_history_v2_island_rush';
  await page.addInitScript((storageKey) => {
    localStorage.setItem(storageKey, JSON.stringify([{ id: 'wrong-mode', playerName: '本人', score: 7,
      gameType: 'flag_rush', islandRegion: 'all', createdAt: '2026-01-01T00:00:00.000Z' }]));
  }, key);
  await page.goto('/');
  const original = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await page.getByRole('button', { name: '島モードのスコア履歴を表示' }).click();
  await expect(page.getByText('端末のスコア履歴を読み込めません。保存データは変更せず保持しています。')).toBeVisible();
  expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe(original);
});

test('damaged legacy history is reported without creating an empty replacement', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise legacy history protection in WebKit.');
  await page.addInitScript(() => {localStorage.setItem('color_game_rankings', '{');});
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByRole('button', { name: '色モードのスコア履歴を表示' }).click();
  await expect(page.getByText('端末のスコア履歴を読み込めません。保存データは変更せず保持しています。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('color_game_rankings'))).toBe('{');
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_color_rush'))).toBeNull();
});

test('score history can show all loaded entries in pages and resets when the mode changes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise history pagination in WebKit.');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    localStorage.setItem('strawberry_player_history_v2_strawberry_rush', JSON.stringify(
      Array.from({ length: 23 }, (_, index) => ({ id: `history-${index}`, playerName: '履歴', score: 23 - index,
        gameType: 'strawberry_rush', islandRegion: 'all',
        createdAt: new Date(Date.UTC(2026, 10, 25) - index * 1_000).toISOString() })),
    ));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await expect(page.getByText('端末履歴は各モード通常200件までです。上限を超える新しいプレイは古い端末記録より優先します。既に200件を超えるデータは保護します。オンラインからは最新100件を取得します。')).toBeVisible();
  await page.getByRole('button', { name: 'いちごモードのスコア履歴を表示' }).click();
  await expect(page.getByLabel(/^14個、/)).toBeVisible();
  await expect(page.getByLabel(/^13個、/)).toHaveCount(0);
  const more = page.getByRole('button', { name: 'スコア履歴をさらに表示。残り13件' });
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByText('23件中10件を表示')).toHaveAttribute('aria-live', 'polite');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('23件中20件を表示')).toBeVisible();
  await expect(page.getByLabel(/^4個、/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'スコア履歴をさらに表示。残り3件' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(/^1個、/)).toBeVisible();
  await expect(page.getByText('23件中23件を表示')).toBeVisible();
  await expect(page.getByRole('button', { name: 'スコア履歴を折りたたむ' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('23件中10件を表示')).toBeVisible();
  await expect(page.getByRole('button', { name: 'スコア履歴をさらに表示。残り13件' })).toBeFocused();
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await expect(page.getByText('表示できる履歴はありません。')).toBeVisible();
  await page.getByRole('button', { name: 'いちごモードを選択' }).click();
  await expect(page.getByRole('button', { name: 'スコア履歴をさらに表示。残り13件' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
});

test('a new offline score is retained even when the full history has future timestamps', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise full history with a skewed clock in WebKit.');
  await page.addInitScript(() => {
    Math.random = () => 0;
    localStorage.setItem('strawberry_player_history_v2_color_rush', JSON.stringify(
      Array.from({ length: 200 }, (_, index) => ({ id: `future-${index}`, playerName: '以前', score: index,
        gameType: 'color_rush', islandRegion: 'all', createdAt: new Date(Date.UTC(2099, 0, 1) + index * 1_000).toISOString() })),
    ));
  });
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: '色モードを選択' }).click();
  await page.getByLabel('プレイヤー名').fill('時計ずれ');
  await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
  await page.getByRole('button', { name: /^選択肢1、/ }).click();
  await expect(page.getByText('スコア: 1', { exact: true })).toBeVisible();
  await page.clock.fastForward(32_000);
  await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  await expect(page.getByText('スコアは端末履歴だけに保存しました。', { exact: false })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('strawberry_player_history_v2_color_rush') ?? '[]')) as { playerName: string }[];
  expect(stored).toHaveLength(200);
  expect(stored.some(({ playerName }) => playerName === '時計ずれ')).toBe(true);
});

test('unsafe invisible player-name controls are rejected before a game starts', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill(`安全\u202e偽装`);
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();

  await expect(page.getByText('使用できない文字が含まれています。')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

test('incorrect answers provide visible and assertive text feedback', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('通知テスト');
  await page.getByRole('button', { name: '国旗モードを選択' }).click();
  await page.getByRole('button', { name: '国旗モードでゲームを開始' }).click();

  const incorrectMessage = page.getByText('不正解。残り時間が3秒減りました。');
  for (let attempt = 0; attempt < 12 && !await incorrectMessage.isVisible(); attempt += 1) {
    await page.getByRole('button', { name: /選択肢[12]、/ }).first().click();
    if (!await incorrectMessage.isVisible()) {
      await page.waitForTimeout(350);
    }
  }

  await expect(incorrectMessage).toBeVisible();
  await expect(incorrectMessage).toHaveAttribute('aria-live', 'assertive');
});

test('home stays within layout and script performance budgets', async ({ page, browserName, request }) => {
  test.skip(browserName !== 'chromium', 'Resource transfer sizes are enforced in Chromium builds.');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeVisible();

  const metrics = await page.evaluate(() => {
    const scripts = performance.getEntriesByType('resource')
      .filter((entry) => entry.name.includes('.js')) as PerformanceResourceTiming[];
    return {
      encodedScriptBytes: scripts.reduce((total, entry) => total + entry.encodedBodySize, 0),
      navigationMs: performance.getEntriesByType('navigation')[0]?.duration ?? Number.POSITIVE_INFINITY,
      hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });

  expect(metrics.encodedScriptBytes).toBeLessThan(600_000);
  expect(metrics.navigationMs).toBeLessThan(5_000);
  expect(metrics.hasHorizontalOverflow).toBe(false);
  expect((await request.get(new URL('_expo/missing.js', page.url()).href)).status()).toBe(404);
});

test('a player can erase device-owned data from the app', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('削除テスト');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await page.getByRole('button', { name: 'ゲームをやめてホームに戻る' }).click();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();

  await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeVisible();
  await expect(page.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
  await expect(page.getByLabel('プレイヤー名')).toHaveValue('');
});

test('missing API configuration cannot erase the only credential for public data', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise identity preservation in WebKit.');
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  await page.addInitScript((storedToken) => {
    localStorage.setItem('player_private_token_v1', storedToken);
    localStorage.setItem('player_name', '削除対象');
  }, token);
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('公開ランキングの接続先が設定されていないため、データを削除できません。運営にお問い合わせください。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe(token);
  expect(await page.evaluate(() => localStorage.getItem('player_name'))).toBe('削除対象');
  await expect(page.getByText(/件の公開スコアと、この端末に保存したデータを削除しました/)).toHaveCount(0);
});

test('missing API configuration does not present an unverified block list as empty', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise block-list fallback in WebKit.');
  await page.addInitScript(() => {localStorage.setItem('player_private_token_v1', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');});
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByText('ブロック一覧を更新できませんでした。')).toBeVisible();
  await expect(page.getByText('ブロックしているプレイヤーはいません。')).toHaveCount(0);
});

test('deletion reports a damaged identity without overwriting it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise damaged identity preservation in WebKit.');
  await page.addInitScript(() => {
    localStorage.setItem('player_private_token_v1', 'broken-identity');
    localStorage.setItem('player_name', '削除対象');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('公開記録の認証情報を読み取れないため、データを削除できません。運営にお問い合わせください。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_private_token_v1'))).toBe('broken-identity');
  expect(await page.evaluate(() => localStorage.getItem('player_name'))).toBe('削除対象');
});

test('successful deletion discloses and resets the online ranking setting', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise reset after opting out in WebKit.');
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('app_settings', JSON.stringify({ darkMode: false, hapticsEnabled: true, onlineRankingsEnabled: false }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await expect(page.getByText('削除後、オンラインランキングの設定は初期値のオンに戻ります。')).toBeVisible();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByLabel('オンラインランキングへ参加')).toBeChecked();
});

test('player data deletion remains available when its revision is corrupt', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise storage recovery in WebKit.');
  await page.addInitScript(() => {
    localStorage.setItem('strawberry_player_data_revision_v1', 'invalid');
    localStorage.setItem('player_name', '削除対象');
    localStorage.setItem('strawberry_player_history_v2_flag_rush', '[]');
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('player_name'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_history_v2_flag_rush'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('strawberry_player_data_revision_v1'))).toBe('invalid-again');
});

test('deletion with a corrupt revision still clears an edited name in another tab', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise storage recovery in WebKit.');
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('strawberry_player_data_revision_v1', 'invalid'));
  await page.getByLabel('プレイヤー名').fill('消去前の名前');
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await expect(page.getByLabel('プレイヤー名')).toHaveValue('');
  } finally {await otherTab.close();}
});

test('deleting data in another tab clears an edited name on the home screen', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the browser storage event in WebKit.');
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('消去前の名前');
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await expect(page.getByLabel('プレイヤー名')).toHaveValue('');
  } finally {await otherTab.close();}
});

test('deleting data in another tab clears a name being edited in my page', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the browser storage event in WebKit.');
  await page.goto('/');
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('textbox', { name: 'プレイヤー名' }).fill('消去前の名前');
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    await otherTab.getByRole('button', { name: 'マイページを開く' }).click();
    await otherTab.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await otherTab.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect(otherTab.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'プレイヤー名' })).toHaveValue('');
    await page.getByRole('textbox', { name: 'プレイヤー名' }).fill('新しい名前');
    await page.getByRole('button', { name: 'プレイヤー名を保存' }).click();
    await expect(page.getByText('プレイヤー名を保存しました。')).toBeVisible();
  } finally {await otherTab.close();}
});

test('a my page opened during deletion clears the name when removal completes', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the browser storage event in WebKit.');
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    await otherTab.evaluate(() => {
      localStorage.setItem('player_name', '消去前の名前');
      localStorage.setItem('strawberry_player_data_revision_v1', '1');
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    const name = page.getByRole('textbox', { name: 'プレイヤー名' });
    await expect(name).toHaveValue('消去前の名前');
    await otherTab.evaluate(() => localStorage.removeItem('player_name'));
    await expect(name).toHaveValue('');
  } finally {await otherTab.close();}
});

test('erasing a history waits for another tab to finish writing it', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the browser-wide lock once in WebKit.');
  const key = 'strawberry_player_history_v2_strawberry_rush';
  await page.goto('/');
  await page.evaluate((storageKey) => localStorage.setItem(storageKey, '[]'), key);
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    await otherTab.evaluate((storageKey) => new Promise<void>((acquired) => {
      void navigator.locks.request(`strawberry:ranking-storage:${storageKey}`, async () => {
        const held = new Promise<void>((release) => {
          (window as unknown as { releaseHistoryLock: () => void }).releaseHistoryLock = release;
        });
        acquired();
        await held;
      });
    }), key);
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect.poll(() => otherTab.evaluate(async (storageKey) => (
      (await navigator.locks.query()).pending?.some(({ name }) => name === `strawberry:ranking-storage:${storageKey}`) ?? false
    ), key)).toBe(true);
    expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBe('[]');
    await otherTab.evaluate(() => (window as unknown as { releaseHistoryLock: () => void }).releaseHistoryLock());
    await expect(page.getByText('0件の公開スコアと、この端末に保存したデータを削除しました。')).toBeVisible();
    expect(await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)).toBeNull();
  } finally {
    await otherTab.close();
  }
});

test('deletion checks queued scores under another tab lock before reporting a storage failure', async ({ page, context }, testInfo) => {
  const scenario = { lock: 'strawberry_pending_scores_v1', stored: 'strawberry_pending_scores_v1', value: '[]', fail: 'public_v3_strawberry_game_rankings' };
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise failed deletion with browser-wide locks in WebKit.');
  await page.goto('/');
  const otherTab = await context.newPage();
  try {
    await otherTab.goto('/');
    test.skip(!(await otherTab.evaluate(() => Boolean(navigator.locks))), 'Web Locks is unavailable.');
    await otherTab.evaluate((lock) => new Promise<void>((acquired) => {
      void navigator.locks.request(lock, async () => {
        const held = new Promise<void>((release) => {
          (window as unknown as { releaseQueueLock: () => void }).releaseQueueLock = release;
        });
        acquired();
        await held;
      });
    }), scenario.lock);
    await page.evaluate(({ stored, value, fail }) => {
      localStorage.setItem(stored, value);
      const original = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        if (key === fail) {
          (window as unknown as { removalFailed: boolean }).removalFailed = true;
          throw new Error('Simulated storage failure');
        }
        return original.call(this, key);
      };
    }, scenario);
    await page.getByRole('button', { name: 'マイページを開く' }).click();
    await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
    await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
    await expect.poll(() => otherTab.evaluate(async (lock) => (
      (await navigator.locks.query()).pending?.some(({ name }) => name === lock) ?? false
    ), scenario.lock)).toBe(true);
    expect(await page.evaluate(() => Boolean((window as unknown as { removalFailed?: boolean }).removalFailed))).toBe(false);
    const message = page.getByText('一部のデータを削除できなかった可能性があります。通信と端末の保存状態を確認し、もう一度お試しください。');
    await expect(message).toHaveCount(0);
    await otherTab.evaluate(() => (window as unknown as { releaseQueueLock: () => void }).releaseQueueLock());
    await expect(message).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), scenario.stored)).toBeNull();
  } finally {await otherTab.close();}
});

for (const failedKey of ['player_name', 'app_settings'] as const) {
test(`failed ${failedKey} deletion preserves the online ranking opt-out after reload`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise storage failure in WebKit.');
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('app_settings', JSON.stringify({ darkMode: false, hapticsEnabled: true, onlineRankingsEnabled: false }));
  });
  await page.reload();
  await page.evaluate((keyToFail) => {
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === keyToFail) {throw new Error('Simulated storage failure');}
      return original.call(this, key);
    };
  }, failedKey);
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).click();
  await page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' }).click();
  await expect(page.getByText('一部のデータを削除できなかった可能性があります。通信と端末の保存状態を確認し、もう一度お試しください。')).toBeVisible();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('app_settings'))) ?? '{}').onlineRankingsEnabled).toBe(false);
  await page.reload();
  await page.getByRole('button', { name: 'マイページを開く' }).click();
  await page.getByRole('button', { name: '設定を開く' }).click();
  await expect(page.getByLabel('オンラインランキングへ参加')).not.toBeChecked();
});
}
