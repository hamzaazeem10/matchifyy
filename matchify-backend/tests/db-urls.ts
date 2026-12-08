/** One place that decides which PostgreSQL server the tests use. */
export const adminUrl = process.env.TEST_PG_ADMIN_URL ?? 'postgresql://postgres@localhost:5432/postgres';
export const testUrl = adminUrl.replace(/\/[^/?]*(\?|$)/, '/matchify_test$1');
