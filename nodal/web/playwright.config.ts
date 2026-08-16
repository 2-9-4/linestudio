import { defineConfig, devices } from '@playwright/test';

const useDevServer = process.env.PLAYWRIGHT_DEV_SERVER === '1';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${useDevServer ? 5173 : 4173}`,
    trace: 'retain-on-failure',
    video: process.env.PLAYWRIGHT_SYSTEM_CHROME ? 'off' : 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'],
      launchOptions: process.env.PLAYWRIGHT_SYSTEM_CHROME
        ? { executablePath: '/usr/bin/google-chrome' } : undefined } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: `npm run ${useDevServer ? 'dev' : 'preview'} -- --host 127.0.0.1`,
    port: useDevServer ? 5173 : 4173,
    reuseExistingServer: !process.env.CI,
  },
});
