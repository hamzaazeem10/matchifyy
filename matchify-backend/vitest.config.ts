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
      DATABASE_URL: testUrl,
      DATABASE_SSL: 'false',
      JWT_SECRET: 'test-secret-that-is-long-enough-for-hs256-signing',
      APP_URL: 'http://localhost:5173',
      MAIL_MODE: 'disabled',
      RATE_LIMIT: 'off',
      TEST_PG_ADMIN_URL: adminUrl,
    },
  },
});
