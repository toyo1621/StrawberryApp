import { defineConfig } from '@playwright/test';
import base, { previewServer, rankingTests } from './playwright.config';

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: rankingTests,
  workers: 2,
  outputDir: '.tmp/playwright-moderation-results',
  reporter: [['list'], ['html', { outputFolder: '.tmp/playwright-moderation-report', open: 'never' }]],
  projects: base.projects?.filter((project) => ['desktop-chromium', 'compact-mobile-chromium', 'desktop-webkit'].includes(project.name ?? '')),
  webServer: [
    {
      command: 'node scripts/serve-test-rankings.mjs',
      url: 'http://127.0.0.1:43999/health',
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
    {
      ...previewServer,
      env: { ...previewServer.env, EXPO_PUBLIC_RANKINGS_API_URL: 'http://127.0.0.1:43999' },
    },
  ],
});
