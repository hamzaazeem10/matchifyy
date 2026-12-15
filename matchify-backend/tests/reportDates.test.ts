import { afterAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await pool.end();
});

describe('report dates', () => {
  it('refuses a date that doesn’t exist instead of rolling it over, and still takes real ones', async () => {
    const owner = await register(uniqueUser({ role: 'ground_owner' }));
    const as = { Authorization: `Bearer ${owner.token}` };
    for (const [from, to] of [['2026-02-30', '2026-03-05'], ['2026-01-01', '2026-13-01'], ['2026-04-31', '2026-05-01']]) {
      const res = await request(app).get('/api/analytics').set(as).query({ from, to });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/doesn’t exist/);
    }
    expect((await request(app).get('/api/analytics').set(as).query({ from: '2028-02-28', to: '2028-02-29' })).status).toBe(200); // a leap day is real
  });
});
