import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { COLORS } from '../src/data/colors';

const colorChannels = (color: string): number[] => {
  const hex = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  const values = hex ? hex.slice(1).map((part) => Number.parseInt(part, 16)) : color.match(/\d+/g)?.slice(0, 3).map(Number);
  if (values?.length !== 3) {throw new Error(`Invalid color: ${color}`);}
  return values;
};

const contrastRatio = (first: string, second: string): number => {
  const luminance = (color: string) => colorChannels(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [a, b] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (a + 0.05) / (b + 0.05);
};

const countColorPixels = async (element: Locator, color: string): Promise<number> => {
  const rgb = colorChannels(color);
  const pixels = await sharp(await element.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let matching = 0;
  for (let index = 0; index < pixels.data.length; index += pixels.info.channels) {
    if (rgb.every((value, channel) => Math.abs(pixels.data[index + channel] - value) <= 10)) {matching += 1;}
  }
  return matching;
};

const doubleVisibleText = async (page: Page) => page.evaluate(() => {
  for (const element of document.querySelectorAll<HTMLElement>('body *')) {
    const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    if (hasText || element instanceof HTMLInputElement) {
      element.style.fontSize = `${Number.parseFloat(getComputedStyle(element).fontSize) * 2}px`;
      element.style.lineHeight = 'normal';
    }
  }
});

for (const darkMode of [false, true]) {
  test(`color swatch outlines remain distinguishable in ${darkMode ? 'dark' : 'light'} mode`, async ({ page }, testInfo) => {
    test.skip(!['desktop-webkit', 'desktop-chromium', 'desktop-firefox'].includes(testInfo.project.name), 'Exercise swatch outlines in desktop browsers.');
    const whiteIndex = COLORS.findIndex((color) => color.hex.toUpperCase() === '#FFFFFF');
    expect(whiteIndex).toBeGreaterThanOrEqual(0);
    await page.addInitScript(({ dark, random }) => {
      Math.random = () => random;
      localStorage.setItem('app_settings', JSON.stringify({ darkMode: dark, hapticsEnabled: false, onlineRankingsEnabled: false }));
    }, { dark: darkMode, random: (whiteIndex + 0.1) / COLORS.length });
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('表示確認');
    await page.getByRole('button', { name: '色モードを選択' }).click();
    await page.getByRole('button', { name: '色モードでゲームを開始' }).click();
    const choices = page.getByRole('button', { name: /^選択肢[12]、/ });
    await expect(choices).toHaveCount(2);
    await expect(page.getByRole('button', { name: /カラーコード#FFFFFF$/ })).toHaveCount(1);
    for (const choice of await choices.all()) {
      const swatch = choice.getByTestId('color-swatch');
      await expect(swatch).toBeVisible();
      const colors = await swatch.evaluate((element) => {
        const parent = element.closest('button');
        if (!parent) {throw new Error('Color swatch has no choice button');}
        const style = getComputedStyle(element);
        return { border: style.borderTopColor, width: Number.parseFloat(style.borderTopWidth), background: getComputedStyle(parent).backgroundColor };
      });
      expect(colors.width).toBeGreaterThanOrEqual(1);
      expect(contrastRatio(colors.border, colors.background)).toBeGreaterThanOrEqual(3);
      expect(await countColorPixels(swatch, colors.border)).toBeGreaterThan(10);
    }
  });
}

test('the game viewport stays between 9:20 and 4:3 and is centered', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'One WebKit run covers the representative viewport sizes.');
  await page.goto('/');
  const stage = page.getByTestId('game-viewport');
  for (const [width, height] of [[320, 568], [390, 844], [1024, 1366], [1366, 1024], [390, 1000], [1440, 720]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Math.abs((await stage.boundingBox())!.width - Math.min(width, height * 4 / 3))).toBeLessThan(2);
    const box = (await stage.boundingBox())!;
    expect(Math.abs(box.height - Math.min(height, width * 20 / 9))).toBeLessThan(2);
    expect(Math.abs(box.x - (width - box.width) / 2)).toBeLessThan(2);
    expect(Math.abs(box.y - (height - box.height) / 2)).toBeLessThan(2);
  }
});

test('iPad split view retains the draft, focus, area and period without clipping controls', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise iPad multitasking in WebKit.');
  const context = await browser.newContext({ ...devices['iPad Pro 11'], baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('group', { name: 'ゲームモード' }).getByRole('button', { name: '島モードを選択' }).tap();
    const area = page.getByRole('group', { name: '島の出題エリア' }).getByRole('button', { name: /^四国を出題/ });
    const period = page.getByRole('button', { name: '週別ランキング' });
    await area.tap();
    await period.tap();
    const name = page.getByRole('textbox', { name: 'プレイヤー名' });
    await name.fill('四国テスト');
    const start = page.getByRole('button', { name: '島モードでゲームを開始' });
    const heading = page.getByRole('heading', { name: '四国ランキング' });
    for (const [width, height] of [[1194, 834], [375, 667], [760, 1024], [507, 834], [834, 1194]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => {
        const left = await start.boundingBox();
        const right = await heading.boundingBox();
        if (!left || !right) {return false;}
        return width >= 760 ? left.x + left.width < right.x : left.y + left.height < right.y;
      }).toBe(true);
      await expect(name).toHaveValue('四国テスト');
      await expect(name).toBeFocused();
      await expect(area).toHaveAttribute('aria-pressed', 'true');
      await expect(period).toHaveAttribute('aria-pressed', 'true');
      await expect(start).toBeInViewport({ ratio: 0.99 });
      const controls = page.getByRole('button', { name: /モードを選択|出題エリアに選択|モードでゲームを開始/ });
      expect(await controls.evaluateAll((buttons) => buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth
          && button.scrollWidth <= button.clientWidth + 1;
      }))).toBe(true);
    }
    await start.tap();
    await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeEnabled();
  } finally {await context.close();}
});

test('island region names remain readable and selectable on iPhone SE', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the small island selector in WebKit.');
  const context = await browser.newContext({ ...devices['iPhone SE'], baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: '島モードを選択' }).tap();
    await expect(page.getByRole('button', { name: '島モードでゲームを開始' })).toBeInViewport({ ratio: 0.99 });
    const chubu = page.getByRole('button', { name: /^中部・近畿を出題エリアに選択/ });
    await chubu.scrollIntoViewIfNeeded();
    const label = chubu.getByText('中部・近畿', { exact: true });
    expect((await label.boundingBox())!.height).toBeLessThanOrEqual(19);
    expect((await chubu.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const hokkaido = page.getByRole('button', { name: /^北海道・東北を出題エリアに選択/ });
    await expect(hokkaido).toContainText('北海道・ 東北');
    await chubu.tap();
    await expect(chubu).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('プレイヤー名').fill('Layout QA');
    await page.getByRole('button', { name: '島モードでゲームを開始' }).tap();
    await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeVisible();
  } finally {await context.close();}
});

for (const darkMode of [false, true]) {
  for (const golden of [false, true]) {
    test(`island silhouettes remain distinguishable in ${darkMode ? 'dark' : 'light'} mode with ${golden ? 'golden' : 'regular'} islands`, async ({ page }, testInfo) => {
      test.skip(!['desktop-webkit', 'desktop-chromium', 'desktop-firefox'].includes(testInfo.project.name), 'Exercise island contrast in desktop browsers.');
      await page.addInitScript(({ dark, gold }) => {
        Math.random = () => gold ? 0 : 0.5;
        localStorage.setItem('app_settings', JSON.stringify({ darkMode: dark, hapticsEnabled: false, onlineRankingsEnabled: false }));
      }, { dark: darkMode, gold: golden });
      await page.goto('/');
      await page.getByLabel('プレイヤー名').fill('表示確認');
      await page.getByRole('button', { name: '島モードを選択' }).click();
      await page.getByRole('button', { name: '島モードでゲームを開始' }).click();
      const choices = page.getByRole('button', { name: /^選択肢[12]、/ });
      await expect(choices).toHaveCount(2);
      await expect(choices.first()).toBeEnabled();
      const colors: string[] = [];
      for (const choice of await choices.all()) {
        const { foreground, background } = await choice.evaluate(async (button) => {
          const image = button.querySelector('img');
          if (!image || !image.complete || !image.naturalWidth) {throw new Error('Island image is not loaded');}
          const tint = button.querySelector('feFlood')?.getAttribute('flood-color');
          const svg = tint ? null : new DOMParser().parseFromString(await (await fetch(image.currentSrc)).text(), 'image/svg+xml');
          return { foreground: tint ?? svg?.querySelector('[fill]')?.getAttribute('fill') ?? '', background: getComputedStyle(button).backgroundColor };
        });
        colors.push(foreground.toLowerCase());
        expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(3);
        expect(await countColorPixels(choice, foreground)).toBeGreaterThan(10);
      }
      if (golden) {expect(colors).toContain(darkMode ? '#fbbf24' : '#996000');}
    });
  }
}

for (const deviceName of ['iPhone SE landscape', 'iPhone 13 landscape']) {
  test(`${deviceName} home shows the name disclosure and start action without scrolling`, async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the short iPhone layout in WebKit.');
    const context = await browser.newContext({ ...devices[deviceName], baseURL });
    try {
      const page = await context.newPage();
      await page.goto('/');
      const disclosure = page.getByText('ランキング参加時に名前が公開されます。');
      const start = page.getByRole('button', { name: 'いちごモードでゲームを開始' });
      await expect(page.getByText('つめチャレ！', { exact: true })).toBeInViewport({ ratio: 0.99 });
      await expect(page.getByRole('heading', { name: 'いちごつめ！' })).toBeInViewport({ ratio: 0.99 });
      await expect(disclosure).toBeInViewport({ ratio: 0.99 });
      await expect(start).toBeInViewport({ ratio: 0.99 });
      const [disclosureBox, startBox] = await Promise.all([disclosure.boundingBox(), start.boundingBox()]);
      expect(disclosureBox!.y + disclosureBox!.height).toBeLessThanOrEqual(startBox!.y);
      expect(startBox!.height).toBeGreaterThanOrEqual(44);
      const buttons = page.getByRole('button', { name: /^(いちご|島|色|国旗)モードを選択$/ });
      await expect(buttons).toHaveCount(4);
      for (const button of await buttons.all()) {
        const box = (await button.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        await expect(button).toBeInViewport({ ratio: 0.99 });
      }
      await page.getByLabel('プレイヤー名').fill('Layout QA');
      await start.tap();
      await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeVisible();
    } finally {await context.close();}
  });
}

test('simulated double-size home text keeps the disclosure and start action reachable', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise text scaling in WebKit.');
  const context = await browser.newContext({ ...devices['iPhone 13'], baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const disclosure = page.getByText('ランキング参加時に名前が公開されます。');
    await expect(disclosure).toBeVisible();
    await doubleVisibleText(page);
    const start = page.getByRole('button', { name: 'いちごモードでゲームを開始' });
    await start.scrollIntoViewIfNeeded();
    await expect(disclosure).toBeInViewport({ ratio: 0.99 });
    await expect(start).toBeInViewport({ ratio: 0.99 });
    const [disclosureBox, startBox] = await Promise.all([disclosure.boundingBox(), start.boundingBox()]);
    expect(disclosureBox!.y + disclosureBox!.height).toBeLessThanOrEqual(startBox!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByLabel('プレイヤー名').fill('Layout QA');
    await start.tap();
    await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeVisible();
  } finally {await context.close();}
});

test('simulated double-size game text permits scrolling to and tapping an answer', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise short-screen text scaling in WebKit.');
  const context = await browser.newContext({ ...devices['iPhone SE landscape'], baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Layout QA');
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).tap();
    const answer = page.getByRole('button', { name: /^選択肢1、/ });
    await expect(answer).toBeVisible();
    await doubleVisibleText(page);
    const remainingTime = page.getByLabel(/^残り時間[\d.]+秒$/);
    await expect(remainingTime).toBeInViewport({ ratio: 0.99 });
    expect((await remainingTime.boundingBox())!.height).toBeLessThan(60);
    await expect(page.getByRole('button', { name: 'ゲームをやめてホームに戻る' })).toContainText('やめる');
    await answer.scrollIntoViewIfNeeded();
    await expect(answer).toBeInViewport({ ratio: 0.99 });
    await answer.tap();
    await expect(answer).toBeDisabled();
  } finally {await context.close();}
});

for (const mode of ['いちご', '島', '色', '国旗']) {
  test(`${mode} stays playable in both orientations on iPhone and iPad`, async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise touch and rotation in WebKit.');
    for (const name of ['iPhone SE', 'iPhone 13', 'iPad Pro 11']) {
      const device = devices[name];
      const context = await browser.newContext({ ...device, baseURL });
      try {
        const page = await context.newPage();
        if (mode === '島') {await page.addInitScript(() => {Math.random = () => 0;});}
        await page.goto('/');
        await page.getByLabel('プレイヤー名').fill('Layout QA');
        await page.getByRole('button', { name: `${mode}モードを選択` }).tap();
        await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).tap();
        const answers = page.getByRole('button', { name: /^選択肢[12]、/ });
        const timer = page.getByRole('progressbar', { name: '残り時間' });
        await expect(answers).toHaveCount(2);
        const labels = await answers.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
        const landscape = devices[`${name} landscape`].viewport;
        await page.setViewportSize(landscape);
        await expect(timer).toBeInViewport({ ratio: 0.99 });
        for (const answer of await answers.all()) {
          await expect(answer).toBeInViewport({ ratio: 0.99 });
          const box = (await answer.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        expect(await answers.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))).toEqual(labels);
        await answers.first().tap();
        await expect(answers.first()).toBeDisabled();
        await page.setViewportSize(device.viewport);
        await expect(answers.last()).toBeInViewport({ ratio: 0.99 });
      } finally {
        await context.close();
      }
    }
  });
}

test('the result offers replay and home without scrolling on an iPhone SE landscape', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the smallest iPhone WebKit layout with touch.');
  const context = await browser.newContext({ ...devices['iPhone SE landscape'], baseURL });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {Math.random = () => 0.5;});
    await page.clock.install();
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Layout QA');
    await page.getByRole('button', { name: '島モードを選択' }).tap();
    await page.getByRole('button', { name: '島モードでゲームを開始' }).tap();
    const choice = page.getByRole('button', { name: /^選択肢2、/ });
    await choice.tap();
    await page.clock.fastForward(33_000);

    await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
    await expect(page.getByText('端末履歴のみ', { exact: true })).toBeVisible();
    const replay = page.getByRole('button', { name: '島モードをもう一度遊ぶ' });
    const home = page.getByRole('button', { name: 'ホームに戻る' });
    await expect(replay).toBeInViewport({ ratio: 0.99 });
    await expect(home).toBeInViewport({ ratio: 0.99 });
    const [replayBox, homeBox] = await Promise.all([replay.boundingBox(), home.boundingBox()]);
    expect(replayBox!.x + replayBox!.width).toBeLessThanOrEqual(homeBox!.x);
    expect(Math.min(replayBox!.height, homeBox!.height)).toBeGreaterThanOrEqual(44);
    await replay.tap();
    await expect(choice).toBeEnabled();
  } finally {
    await context.close();
  }
});

test('both memory challenges fit and remain tappable on iPhone SE landscape', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the memory challenges in WebKit.');
  const context = await browser.newContext({ ...devices['iPhone SE landscape'], baseURL });
  try {
    const page = await context.newPage();
    await page.clock.install();
    await page.goto('/');
    await page.getByLabel('プレイヤー名').fill('Layout QA');
    await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).tap();
    await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeEnabled();
    await page.clock.fastForward(40_000);
    for (const heading of ['記憶チャレンジ', '最終記憶チャレンジ']) {
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeInViewport({ ratio: 0.99 });
      const choices = page.getByRole('button', { name: /^選択肢[1-4]、/ });
      await expect(choices).toHaveCount(4);
      const boxes = await Promise.all((await choices.all()).map(async (choice) => {
        await expect(choice).toBeInViewport({ ratio: 0.99 });
        return (await choice.boundingBox())!;
      }));
      expect(boxes.every((box) => Math.min(box.width, box.height) >= 44)).toBe(true);
      expect(Math.max(...boxes.map(({ y }) => y)) - Math.min(...boxes.map(({ y }) => y))).toBeLessThan(2);
      await choices.first().tap();
      await page.clock.runFor(1_300);
    }
    await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
  } finally {await context.close();}
});

test('memory choices keep usable touch targets on an unusually narrow short viewport', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the narrow memory layout in WebKit.');
  await page.setViewportSize({ width: 220, height: 320 });
  await page.clock.install();
  await page.goto('/');
  await page.getByLabel('プレイヤー名').fill('Layout QA');
  await page.getByRole('button', { name: 'いちごモードでゲームを開始' }).click();
  await expect(page.getByRole('button', { name: /^選択肢1、/ })).toBeEnabled();
  await page.clock.fastForward(40_000);
  await expect(page.getByRole('heading', { name: '記憶チャレンジ', exact: true })).toBeVisible();
  const choices = page.getByRole('button', { name: /^選択肢[1-4]、/ });
  await expect(choices).toHaveCount(4);
  for (const choice of await choices.all()) {
    await choice.scrollIntoViewIfNeeded();
    const box = (await choice.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await choices.last().click();
  await page.clock.runFor(1_300);
  await expect(page.getByRole('heading', { name: '最終記憶チャレンジ', exact: true })).toBeVisible();
});

test('the deletion warning and actions fit on iPhone and iPad in both orientations', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise the deletion dialog in WebKit.');
  for (const deviceName of ['iPhone SE', 'iPhone SE landscape', 'iPad Pro 11', 'iPad Pro 11 landscape']) {
    const context = await browser.newContext({ ...devices[deviceName], baseURL });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await page.getByRole('button', { name: 'マイページを開く' }).tap();
      await page.getByRole('button', { name: 'プレイヤーデータの削除確認を開く' }).tap();
      const warning = page.getByText('削除後、オンラインランキングの設定は初期値のオンに戻ります。');
      const cancel = page.getByRole('button', { name: 'データ削除をキャンセル' });
      const confirm = page.getByRole('button', { name: 'すべてのプレイヤーデータを削除' });
      for (const item of [warning, cancel, confirm]) {await expect(item).toBeInViewport({ ratio: 0.99 });}
      const [warningBox, cancelBox, confirmBox] = await Promise.all([warning.boundingBox(), cancel.boundingBox(), confirm.boundingBox()]);
      expect(warningBox!.y + warningBox!.height).toBeLessThanOrEqual(Math.min(cancelBox!.y, confirmBox!.y));
      expect(cancelBox!.x + cancelBox!.width).toBeLessThanOrEqual(confirmBox!.x);
      expect(Math.min(cancelBox!.height, confirmBox!.height)).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
      await cancel.tap();
      await expect(page.getByRole('dialog', { name: 'プレイヤーデータの削除確認' })).toHaveCount(0);
    } finally {await context.close();}
  }
});

test('ranking settings remain legible and tappable on iPhone and iPad', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-webkit', 'Exercise settings touch targets in WebKit.');
  for (const deviceName of ['iPhone SE', 'iPhone SE landscape', 'iPad Pro 11', 'iPad Pro 11 landscape']) {
    const context = await browser.newContext({ ...devices[deviceName], baseURL });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await page.getByRole('button', { name: 'マイページを開く' }).tap();
      await page.getByRole('button', { name: '設定を開く' }).tap();
      const toggle = page.getByRole('switch', { name: 'オンラインランキングへ参加' });
      const explanation = page.locator('#ranking-setting-description');
      await toggle.scrollIntoViewIfNeeded();
      const [toggleBox, textBox] = await Promise.all([toggle.boundingBox(), explanation.boundingBox()]);
      expect(Math.min(toggleBox!.width, toggleBox!.height)).toBeGreaterThanOrEqual(44);
      expect(textBox!.x + textBox!.width).toBeLessThanOrEqual(toggleBox!.x);
      await toggle.tap();
      await expect(toggle).not.toBeChecked();
      await toggle.tap();
      await expect(toggle).toBeChecked();
    } finally {await context.close();}
  }
});

for (const mode of ['島', 'いちご', '国旗', '色']) {
test(`keyboard play in ${mode} retains the answer position without pulling focus back from quit`, async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: `${mode}モードを選択` }).click();
  await page.getByLabel('プレイヤー名').fill('連続回答');
  await page.getByRole('button', { name: `${mode}モードでゲームを開始` }).click();
  const answer = page.getByRole('button', { name: /^選択肢1、/ });
  const quit = page.getByRole('button', { name: 'ゲームをやめてホームに戻る' });
  await expect(answer).toBeEnabled();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await answer.focus();
  await page.keyboard.press('Enter');
  await expect(answer).toBeDisabled();
  await page.clock.runFor(500);
  await expect(answer).toBeEnabled();
  await expect(answer).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answer).toBeDisabled();
  await quit.focus();
  await page.clock.runFor(500);
  await expect(answer).toBeEnabled();
  await expect(quit).toBeFocused();
});
}

test('the first island question loads both shapes within the UI budget on a delayed connection', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chromium', 'Run the mobile first-question budget once.');
  await page.route('**/*.svg', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '島モードを選択' }).click();
  await page.getByLabel('プレイヤー名').fill('Island QA');
  await page.getByRole('button', { name: '島モードでゲームを開始' }).click();
  const answer = page.getByRole('button', { name: /選択肢[12]、/ });
  await expect.poll(async () => answer.locator('img').evaluateAll((images) => images
    .filter((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0).length),
  { timeout: 5_000 }).toBe(2);
});

for (const outcome of ['resumes after retry', 'ends at the session limit']) {
  test(`second island pair preserves playable time and ${outcome}`, async ({ page }, testInfo) => {
    test.skip(!['desktop-webkit', 'mobile-chromium'].includes(testInfo.project.name));
    await page.clock.install();
    await page.goto('/');
    await page.getByRole('button', { name: '島モードを選択' }).click();
    await page.getByLabel('プレイヤー名').fill('Island QA');
    await page.getByRole('button', { name: '島モードでゲームを開始' }).click();
    const answer = page.getByRole('button', { name: /^選択肢1、/ });
    const timer = page.getByRole('progressbar', { name: '残り時間' });
    await expect(answer).toBeEnabled();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {release = resolve;});
    await page.route('**/*.svg', async route => {await held; await route.continue();});
    try {
      await answer.click();
      await expect(page.getByText('島影を読み込み中…')).toBeVisible();
      await expect(answer).toBeDisabled();
      await page.clock.fastForward(300);
      const remaining = await timer.getAttribute('aria-valuetext');
      await page.clock.fastForward(11_000);
      const retry = page.getByRole('button', { name: '島影を再読み込み' });
      await expect(retry).toBeVisible();
      await retry.click();
      await expect(answer).toBeDisabled();
      await page.clock.fastForward(5_000);
      await expect(timer).toHaveAttribute('aria-valuetext', remaining!);
      if (outcome === 'ends at the session limit') {
        await page.clock.fastForward(250_000);
        await expect(timer).toBeVisible();
        await page.clock.fastForward(35_000);
        await expect(page.getByRole('heading', { name: 'ゲーム終了' })).toBeVisible();
        return;
      }
      release();
      await expect(answer).toBeEnabled();
      await page.clock.fastForward(1000);
      await expect(timer).not.toHaveAttribute('aria-valuetext', remaining!);
    } finally {release();}
  });
}

for (const scenario of ['HTTP error', 'stalled response'] as const) {
  test(`island gameplay waits for the first pair and recovers from an image ${scenario}`, async ({ page }, testInfo) => {
    test.skip(!['desktop-webkit', 'mobile-chromium'].includes(testInfo.project.name), 'Cover WebKit and mobile Chromium image events.');
    let releaseImages!: () => void;
    const held = new Promise<void>((resolve) => {releaseImages = resolve;});
    let broken = true;
    await page.route('**/*.svg', async (route) => {
      await held;
      if (broken) {
        await route.fulfill({ status: 503 });
      } else {
        await route.continue();
      }
    });
    try {
      await page.clock.install();
      await page.goto('/');
      await page.getByRole('button', { name: '島モードを選択' }).click();
      await page.getByLabel('プレイヤー名').fill('Island QA');
      await page.getByRole('button', { name: '島モードでゲームを開始' }).click();
      const answers = page.getByRole('button', { name: /^選択肢[12]、/ });
      const timer = page.getByRole('progressbar', { name: '残り時間' });
      await expect(answers).toHaveCount(2);
      const originalLabels = await answers.evaluateAll((entries) => entries.map((entry) => entry.getAttribute('aria-label')));
      await page.clock.fastForward(scenario === 'HTTP error' ? 6_000 : 11_000);
      await expect(timer).toHaveAttribute('aria-valuetext', '残り30.0秒');
      for (const answer of await answers.all()) {await expect(answer).toBeDisabled();}

      if (scenario === 'HTTP error') {releaseImages();}
      const retry = page.getByRole('button', { name: '島影を再読み込み' });
      await expect(retry).toBeVisible();
      await expect(timer).toHaveAttribute('aria-valuetext', '残り30.0秒');
      releaseImages();
      broken = false;
      await retry.click();
      for (const answer of await answers.all()) {await expect(answer).toBeEnabled();}
      expect(await answers.evaluateAll((entries) => entries.map((entry) => entry.getAttribute('aria-label')))).toEqual(originalLabels);
      await page.clock.fastForward(1_000);
      await expect(timer).not.toHaveAttribute('aria-valuetext', '残り30.0秒');
    } finally {releaseImages();}
  });
}
