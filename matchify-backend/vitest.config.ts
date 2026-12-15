import { defineConfig } from 'vitest/config';
import { adminUrl, testUrl } from './tests/db-urls.ts';

/**
 * Tests need a local PostgreSQL server. TEST_PG_ADMIN_URL points at any database on it;
 * the suite creates and drops its own `matchify_test` database there.
 */

export default defineConfig({
  test: {
    globals: true,
    globalSetup: ['tests/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      // No file by this name: a developer's own .env must never change what the tests see.
      DOTENV_CONFIG_PATH: 'tests/no.env',
      DATABASE_URL: testUrl,
      DATABASE_SSL: 'false',
      JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256-signing',
      APP_URL: 'http://localhost:5173',
      MAIL_MODE: 'disabled',
      // Test accounts use @matchify.test; real sign-ups are limited to the approved providers (auth/emailDomains.ts).
      EMAIL_DOMAIN_ALLOWLIST_EXTRA: 'matchify.test',
      RATE_LIMIT: 'off',
      // The wallet payment is off in production; the tests keep its rules covered (wallet-paid bookings still refund).
      WALLET_PAYMENTS: 'on',
      // Never use a developer's .env for these: tests must not call a real AI service or spend LLM credits.
      // Suites that need them start local fakes and set the values themselves.
      AI_SERVICE_URL: '',
      AI_API_KEY: '',
      AI_JOBS: 'off',
      AI_PROVIDER: 'none',
      LLM_FALLBACK_PROVIDER: 'none',
      FIREBASE_SERVICE_ACCOUNT: '',
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
      // Route tests replace fetch with a fake; these keep the defaults in place whatever a developer's .env says.
      ROUTING: 'on',
      OSRM_URL: 'https://router.project-osrm.org',
      VALHALLA_URL: 'https://valhalla1.openstreetmap.de',
      TEST_PG_ADMIN_URL: adminUrl,
    },
  },
});
