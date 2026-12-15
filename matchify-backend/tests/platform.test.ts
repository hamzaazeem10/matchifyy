// Phase 8: public platform numbers, and production hardening (headers, limits, errors that leak nothing).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetPublicStats } from '../src/stats/public.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await pool.end();
});

describe('public stats', () => {
  it('counts real players without sign-in, and leaves simulated accounts out', async () => {
    resetPublicStats();
    const before = (await request(app).get('/api/stats/public')).body;
    expect(before).toEqual({ facilities: expect.any(Number), players: expect.any(Number), gamesPlayed: expect.any(Number), openMatches: expect.any(Number) });
    await register(uniqueUser());
    const sim = await register(uniqueUser());
    await pool.query('UPDATE users SET is_simulated = true WHERE user_id = $1', [sim.user.id]);
    resetPublicStats();
    const res = await request(app).get('/api/stats/public');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('max-age=300');
    expect(res.body.players).toBe(before.players + 1);
  });
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

describe('under concurrency', () => {
  let owner: Session;
  const slots: string[] = [];

  beforeAll(async () => {
    owner = await register(uniqueUser({ role: 'ground_owner' }));
    const f = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Race Arena', description: '', address: 'Street 1', city: 'G-9, Islamabad', phone: '051 1111111', email: 'race@arena.test', sportIds: ['sport_futsal'], status: 'active' });
    const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: f.body.id, name: 'Pitch', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [f.body.id]);
    const day = (await pool.query<{ d: string }>(`SELECT (app_now() + interval '3 day')::date::text AS d`)).rows[0]!.d;
    for (const h of [10, 11, 12, 13, 14, 15, 16]) {
      slots.push((await request(app).post('/api/slots').set(as(owner)).send({ court_id: c.body.id, date: day, start_time: `${h}:00`, end_time: `${h + 1}:00`, price: 3000 })).body.id);
    }
  });

  it('twelve players booking the same slot at once: exactly one gets it', async () => {
    const players = await Promise.all(Array.from({ length: 12 }, () => register(uniqueUser())));
    await Promise.all(players.map((p) => request(app).post('/api/wallet/topup').set(as(p)).send({ amount: 5000, idempotency_key: randomUUID() })));
    const results = await Promise.all(players.map((p) => request(app).post('/api/bookings').set(as(p)).send({ slot_id: slots[0], payment_method: 'wallet', idempotency_key: randomUUID() })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE slot_id = $1 AND booking_status NOT IN ('Cancelled', 'Rejected')`, [slots[0]]);
    expect(rows[0].n).toBe(1);
    // Everyone who didn't get it still has all their money.
    const balances = await pool.query<{ b: string }>(`SELECT wallet_balance::text AS b FROM users WHERE user_id = ANY($1::bigint[])`, [players.map((p) => p.user.id)]);
    expect(balances.rows.map((r) => Number(r.b)).sort((a, b) => a - b)).toEqual([2000, ...Array(11).fill(5000)]);
  });

  it('a player booking two overlapping courts at once gets only one', async () => {
    const p = await register(uniqueUser());
    const other = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: (await pool.query('SELECT c.ground_id FROM courts c JOIN slots s ON s.court_id = c.court_id WHERE s.slot_id = $1', [slots[1]])).rows[0].ground_id, name: 'Pitch 2', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
    const day = (await pool.query<{ d: string }>('SELECT slot_date::text AS d FROM slots WHERE slot_id = $1', [slots[0]])).rows[0]!.d;
    const twin = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: other.body.id, date: day, start_time: '17:00', end_time: '18:00', price: 3000 })).body.id;
    const mine = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: (await pool.query('SELECT court_id FROM slots WHERE slot_id = $1', [slots[0]])).rows[0].court_id, date: day, start_time: '17:00', end_time: '18:00', price: 3000 })).body.id;
    const results = await Promise.all([twin, mine].map((id) => request(app).post('/api/bookings').set(as(p)).send({ slot_id: id, payment_method: 'cash', idempotency_key: randomUUID() })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
  });

  it('one wallet paying for five bookings at once never goes below zero', async () => {
    const p = await register(uniqueUser());
    await request(app).post('/api/wallet/topup').set(as(p)).send({ amount: 7000, idempotency_key: randomUUID() });
    const results = await Promise.all(slots.slice(1, 6).map((id) => request(app).post('/api/bookings').set(as(p)).send({ slot_id: id, payment_method: 'wallet', idempotency_key: randomUUID() })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status !== 201).every((r) => r.status === 402)).toBe(true); // "top up", not an error
    const { rows } = await pool.query<{ b: string }>('SELECT wallet_balance::text AS b FROM users WHERE user_id = $1', [p.user.id]);
    expect(Number(rows[0]!.b)).toBe(1000);
  });

  it('the same request sent twice books and charges once', async () => {
    const p = await register(uniqueUser());
    await request(app).post('/api/wallet/topup').set(as(p)).send({ amount: 5000, idempotency_key: randomUUID() });
    const key = randomUUID();
    const [a, b] = (await Promise.all([0, 1].map(() => request(app).post('/api/bookings').set(as(p)).send({ slot_id: slots[6], payment_method: 'wallet', idempotency_key: key })))) as [request.Response, request.Response];
    expect([a.status, b.status].sort()).toEqual([200, 201]); // the second gets the first one's booking
    expect(a.body.booking.id).toBe(b.body.booking.id);
    const { rows } = await pool.query<{ b: string }>('SELECT wallet_balance::text AS b FROM users WHERE user_id = $1', [p.user.id]);
    const booked = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE user_id = $1`, [p.user.id]);
    expect(booked.rows[0].n).toBe(1);
    expect(Number(rows[0]!.b)).toBe(2000);
  });
});

describe('hardening', () => {
  it('sends security headers and hides the framework', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeTruthy();
    expect(res.headers['x-frame-options']).toBeTruthy();
  });

  it('refuses huge bodies and malformed JSON with a plain message', async () => {
    const big = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send(`{"email":"${'a'.repeat(300_000)}"}`);
    expect(big.status).toBe(413);
    expect(big.body.message).toBeTruthy();
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/at .*\.(ts|js):\d+/); // no stack traces
  });

  it('answers unknown API paths with JSON 404', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.message).toBeTruthy();
  });

  it('never returns password hashes or tokens in user data', async () => {
    const s = await register(uniqueUser());
    const me = await request(app).get('/api/auth/me').set(as(s));
    expect(JSON.stringify(me.body)).not.toMatch(/password|hash|\$2[aby]\$/i);
  });
});

describe('sign-in protection', () => {
  it('pauses one account after 10 wrong passwords, without blocking others', async () => {
    const { config } = await import('../src/config.js');
    const target = uniqueUser();
    await register(target);
    const bystander = uniqueUser();
    await register(bystander);
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      for (let i = 0; i < 10; i++) {
        const r = await request(app).post('/api/auth/login').set('X-Forwarded-For', `10.0.0.${i}`).send({ email: target.email, password: 'Wrong#Pass1' });
        expect(r.status).toBe(401);
      }
      const locked = await request(app).post('/api/auth/login').send({ email: target.email.toUpperCase(), password: target.password });
      expect(locked.status).toBe(429);
      expect(locked.body.message).toMatch(/reset your password/);
      expect((await request(app).post('/api/auth/login').send({ email: bystander.email, password: bystander.password })).status).toBe(200);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});

describe('serving the web app from the API (WEB_DIST)', () => {
  it('serves the app, falls back to index.html for app routes, caches hashed files, and keeps /api as API', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { config } = await import('../src/config.js');
    const { createApp } = await import('../src/app.js');
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Matchify</title>');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
    writeFileSync(join(dir, 'robots.txt'), 'User-agent: *');
    mkdirSync(join(dir, '.well-known'));
    writeFileSync(join(dir, '.well-known', 'assetlinks.json'), '[]');
    (config as { WEB_DIST: string }).WEB_DIST = dir;
    try {
      const web = createApp();
      const page = await request(web).get('/bookings/12');
      expect(page.status).toBe(200);
      expect(page.text).toContain('<title>Matchify</title>');
      expect(page.headers['cache-control']).toBe('no-cache');
      expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(page.headers['content-security-policy']).toContain('img-src');
      const asset = await request(web).get('/assets/index-abc123.js');
      expect(asset.headers['cache-control']).toMatch(/max-age=31536000.*immutable/);
      expect((await request(web).get('/assets/missing.js')).status).toBe(404);
      expect((await request(web).get('/robots.txt')).text).toContain('User-agent');
      // Android checks this file before it opens links from our emails in the app.
      expect((await request(web).get('/.well-known/assetlinks.json')).body).toEqual([]);
      const api = await request(web).get('/api/nope');
      expect(api.status).toBe(404);
      expect(api.body.message).toBeTruthy(); // JSON, not the app
      expect((await request(web).get('/api/health')).body).toEqual({ status: 'ok' });
    } finally {
      (config as { WEB_DIST: string }).WEB_DIST = '';
    }
  });
});

describe('AI service address', () => {
  it('accepts a full URL or a bare host:port', async () => {
    const { config } = await import('../src/config.js');
    const { aiBaseUrl } = await import('../src/ai/client.js');
    const c = config as { AI_SERVICE_URL: string };
    const before = c.AI_SERVICE_URL;
    try {
      c.AI_SERVICE_URL = 'matchify-ai:8000';
      expect(aiBaseUrl()).toBe('http://matchify-ai:8000');
      c.AI_SERVICE_URL = 'https://ai.example.com/';
      expect(aiBaseUrl()).toBe('https://ai.example.com');
    } finally {
      c.AI_SERVICE_URL = before;
    }
  });
});

describe('database readiness', () => {
  it('health answers 503 with the missing migration until the database has everything this version needs', async () => {
    expect((await request(app).get('/api/health')).status).toBe(200);
    await pool.query('ALTER FUNCTION public.expire_payment_holds() RENAME TO expire_payment_holds_hidden');
    try {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ status: 'migration_needed', missing: ['020_manual_payments.sql'] });
      expect(res.body.message).toMatch(/MIGRATE_CONFIRM=020_manual_payments\.sql/);
    } finally {
      await pool.query('ALTER FUNCTION public.expire_payment_holds_hidden() RENAME TO expire_payment_holds');
    }
    expect((await request(app).get('/api/health')).status).toBe(200);
  });
});
