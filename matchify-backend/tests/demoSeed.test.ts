import { afterAll, describe, expect, it } from 'vitest';
import { seedDemoOnStart } from '../src/demo/onStart.js';
import { runDemoSeed } from '../src/demo/seed.js';
import { app, pool, request } from './helpers.js';

const PASSWORD = 'DemoTest2026x';
const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const idOf = async (email: string) => (await pool.query<{ user_id: string }>('SELECT user_id FROM users WHERE email = $1', [email])).rows[0]?.user_id;
const login = (email: string) => request(app).post('/api/auth/login').send({ email, password: PASSWORD });

afterAll(async () => {
  delete process.env.DEMO_SEED;
  delete process.env.DEMO_PASSWORD;
  await runDemoSeed(null); // leave the shared test database as it was
  await pool.end();
});

describe('demo data at start-up (DEMO_SEED + DEMO_PASSWORD)', () => {
  it('does nothing without DEMO_SEED, or without a password', async () => {
    delete process.env.DEMO_SEED;
    process.env.DEMO_PASSWORD = PASSWORD;
    await seedDemoOnStart();
    expect(await idOf('kamran.owner@matchify.example')).toBeUndefined();
    process.env.DEMO_SEED = '1';
    delete process.env.DEMO_PASSWORD;
    await seedDemoOnStart();
    expect(await idOf('kamran.owner@matchify.example')).toBeUndefined();
  });

  it('seeds once: the owner, captain and player sign in and see their own data', async () => {
    process.env.DEMO_SEED = '1';
    process.env.DEMO_PASSWORD = PASSWORD;
    await seedDemoOnStart();

    const owner = await login('kamran.owner@matchify.example');
    expect(owner.status).toBe(200);
    expect(owner.body.user.role).toBe('ground_owner');
    const venues = await request(app).get('/api/grounds').set(as(owner.body.token));
    expect(venues.body.map((v: { name: string }) => v.name).sort()).toEqual(['Galaxy Sports Complex', 'Kickoff Futsal Arena']);
    expect((await request(app).get('/api/bookings').set(as(owner.body.token))).body.total).toBeGreaterThan(0);

    const captain = await login('bilal.captain@matchify.example');
    expect(captain.body.user.role).toBe('team_captain');
    const player = await login('ahmed.player@matchify.example');
    expect(player.body.user.role).toBe('player');
    expect((await request(app).get('/api/bookings/mine').set(as(player.body.token))).status).toBe(200);
  });

  it('a restart with the same label leaves the data alone; a new label seeds again', async () => {
    const before = await idOf('ahmed.player@matchify.example');
    await seedDemoOnStart();
    expect(await idOf('ahmed.player@matchify.example')).toBe(before);
    process.env.DEMO_SEED = '2';
    await seedDemoOnStart();
    const after = await idOf('ahmed.player@matchify.example');
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);
  });

  it('a weak password changes nothing', async () => {
    const before = await idOf('ahmed.player@matchify.example');
    process.env.DEMO_SEED = '3';
    process.env.DEMO_PASSWORD = 'weak';
    await seedDemoOnStart();
    expect(await idOf('ahmed.player@matchify.example')).toBe(before);
  });
});
