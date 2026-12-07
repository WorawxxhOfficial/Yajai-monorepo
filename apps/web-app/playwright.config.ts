/**
 * End-to-end tests against the real stack: the API on Postgres plus the Vite dev server (same origin through
 * its proxy). Needs a Postgres database for E2E_DATABASE_URL (default: local `yajai_e2e`); migrations run on
 * API start. Every test registers fresh users, so the database never needs resetting.
 * Run: pnpm --filter @yajai/web-app e2e
 */
import { defineConfig, devices } from '@playwright/test';

export const API_PORT = 3000;
export const APP_PORT = 5180;
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://yajai:yajai@localhost:5432/yajai_e2e';
export const E2E_LINE_SECRET = 'e2e-line-secret';
const testKey = (byte: number) => Buffer.alloc(32, byte).toString('base64');

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${APP_PORT}`, trace: 'off', locale: 'th-TH', timezoneId: 'Asia/Bangkok' },
  projects: [
    { name: 'phone-390', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @yajai/api start',
      url: `http://localhost:${API_PORT}/healthz`,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'warn',
        PORT: String(API_PORT),
        DATABASE_URL: E2E_DATABASE_URL,
        PUBLIC_URL: `http://localhost:${APP_PORT}`,
        // fixed keys for a throwaway test database; never used outside e2e
        SESSION_SECRET: testKey(7),
        DATA_ENCRYPTION_KEY: testKey(9),
        // LINE stays in log mode (nothing leaves the machine); the secret lets tests sign webhook calls
        LINE_CHANNEL_SECRET: E2E_LINE_SECRET,
        LINE_BOT_BASIC_ID: '@yajai-e2e',
      },
    },
    { command: `pnpm exec vite --port ${APP_PORT} --strictPort`, url: `http://localhost:${APP_PORT}`, reuseExistingServer: false },
  ],
});
