// Running more than one API instance: rate-limit counts shared through the database, and the scheduled sweep
// run by one instance at a time. Local test database.
import { afterAll, describe, expect, it } from 'vitest';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { PostgresRateLimitStore } from '../src/rateLimitStore.js';
import { sweep } from '../src/ai/jobs.js';
import { pool, request } from './helpers.js';

afterAll(async () => {
  await pool.end();
});

const tag = `t${Date.now()}`;

describe('shared rate-limit store', () => {
  it('two instances count the same client together, and the window resets', async () => {
    const a = new PostgresRateLimitStore(tag);
    const b = new PostgresRateLimitStore(tag); // a second API instance
    a.init({ windowMs: 60_000 } as never);
    b.init({ windowMs: 60_000 } as never);
    expect((await a.increment('ip-1')).totalHits).toBe(1);
    expect((await b.increment('ip-1')).totalHits).toBe(2);
    expect((await a.increment('ip-1')).totalHits).toBe(3);
    expect((await b.increment('ip-2')).totalHits).toBe(1); // other clients are separate
    await a.decrement('ip-1');
    expect((await b.get('ip-1'))?.totalHits).toBe(2);
    await pool.query(`UPDATE rate_limit_hits SET reset_at = now() - interval '1 second' WHERE key = $1`, [`${tag}:ip-1`]);
    expect((await a.increment('ip-1')).totalHits).toBe(1); // a new window
    await b.resetKey('ip-1');
    expect(await a.get('ip-1')).toBeUndefined();
  });

  it('blocks across instances once the limit is reached', async () => {
    const app = (store: PostgresRateLimitStore) => {
      const x = express();
      x.use(rateLimit({ windowMs: 60_000, limit: 3, store, keyGenerator: () => 'same-client', standardHeaders: false, legacyHeaders: false }));
      x.get('/', (_req, res) => res.send('ok'));
      return x;
    };
    const one = app(new PostgresRateLimitStore(`${tag}-b`));
    const two = app(new PostgresRateLimitStore(`${tag}-b`));
    const codes = [];
    for (const target of [one, two, one, two]) codes.push((await request(target).get('/')).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });
});

describe('scheduled sweep', () => {
  it('skips the tick while another instance holds the sweep lock', async () => {
    const other = await pool.connect();
    try {
      await other.query('SELECT pg_advisory_lock(4206317)');
      const started = Date.now();
      await sweep(); // returns at once instead of running or waiting
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await other.query('SELECT pg_advisory_unlock(4206317)');
      other.release();
    }
  });
});
