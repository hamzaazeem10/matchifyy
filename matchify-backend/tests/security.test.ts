// Security regressions: token forgery, cross-site requests, inherited-key lookups from request data, and limits on
// long-lived notification streams. Local test database only.
import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, describe, expect, it } from 'vitest';
import { isIntent } from '../src/assistant/intents.js';
import { config } from '../src/config.js';
import { addStream, MAX_STREAMS_PER_USER, openStreams } from '../src/notifications/live.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('access tokens', () => {
  it('refuses unsigned, foreign-signed and wrong-audience tokens', async () => {
    const me = await register();
    const claims = jwt.decode(me.token) as { sub: string; sid: string };
    const forged = [
      // alg "none": no signature at all
      `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...claims, iss: 'matchify-api', aud: 'matchify-web', exp: Math.floor(Date.now() / 1000) + 600 })}.`,
      // right claims, wrong secret
      jwt.sign({ sid: claims.sid }, 'another-secret-that-is-long-enough-to-sign-hs256', { subject: claims.sub, issuer: 'matchify-api', audience: 'matchify-web', expiresIn: 600 }),
      // right secret, wrong audience
      jwt.sign({ sid: claims.sid }, config.JWT_SECRET, { subject: claims.sub, issuer: 'matchify-api', audience: 'someone-else', expiresIn: 600 }),
      // right secret, already expired
      jwt.sign({ sid: claims.sid, exp: Math.floor(Date.now() / 1000) - 10 }, config.JWT_SECRET, { subject: claims.sub, issuer: 'matchify-api', audience: 'matchify-web' }),
    ];
    for (const token of forged) {
      expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    }
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${me.token}`)).status).toBe(200);
  });

  it('a token for another user id with a real session id is refused', async () => {
    const [a, b] = await Promise.all([register(), register()]);
    const sidA = (jwt.decode(a.token) as { sid: string }).sid;
    const mixed = jwt.sign({ sid: sidA }, config.JWT_SECRET, { subject: String(b.user.id), issuer: 'matchify-api', audience: 'matchify-web', expiresIn: 600 });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${mixed}`)).status).toBe(401);
  });
});

describe('cross-site requests', () => {
  it('CORS grants credentials only to the configured web origin', async () => {
    const evil = await request(app).options('/api/auth/refresh').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const ours = await request(app).options('/api/auth/refresh').set('Origin', config.APP_URL).set('Access-Control-Request-Method', 'POST');
    expect(ours.headers['access-control-allow-origin']).toBe(config.APP_URL);
  });

  it('the refresh cookie is httpOnly, SameSite and scoped to the auth routes', async () => {
    const res = await request(app).post('/api/auth/register').send(uniqueUser());
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('mf_refresh='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
  });
});

describe('inherited keys from request data', () => {
  it('isIntent accepts only real topics', () => {
    expect(isIntent('wallet')).toBe(true);
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', null, 42]) expect(isIntent(key)).toBe(false);
  });

  it('a visitor cannot plant "constructor" or "__proto__" as the conversation topic', async () => {
    for (const intent of ['constructor', '__proto__', 'toString']) {
      const r = await request(app).post('/api/assistant/guest/messages').send({ message: 'and the price?', topic: { intent } });
      expect(r.status).toBe(200);
      expect(r.body.topic?.intent).not.toBe(intent);
      expect(JSON.stringify(r.body)).not.toMatch(/"db"|"userId"/); // the request context never leaks into a reply
    }
  });

  it('admins cannot label a question with an inherited key', async () => {
    const admin = await register();
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
    const r = await request(app).patch('/api/admin/assistant/questions/1').set('Authorization', `Bearer ${admin.token}`).send({ intent: 'constructor' });
    expect(r.status).toBe(400);
  });
});

describe('notification streams', () => {
  function fakeResponse() {
    const res = new EventEmitter() as EventEmitter & { ended: boolean; write: () => boolean; end: () => void };
    res.ended = false;
    res.write = () => true;
    res.end = () => {
      if (res.ended) return;
      res.ended = true;
      res.emit('close');
    };
    return res;
  }

  it('one user can hold only a few streams; opening more closes the oldest', () => {
    const user = 'stream-cap-user';
    const opened = Array.from({ length: MAX_STREAMS_PER_USER + 3 }, () => {
      const res = fakeResponse();
      addStream(user, res as unknown as Response);
      return res;
    });
    expect(openStreams(user)).toBe(MAX_STREAMS_PER_USER);
    expect(opened.slice(0, 3).every((r) => r.ended)).toBe(true);
    expect(opened.slice(3).every((r) => !r.ended)).toBe(true);
    for (const r of opened) r.end();
    expect(openStreams(user)).toBe(0);
  });

  it('a stream ends when its access token would have expired', async () => {
    const res = fakeResponse();
    addStream('stream-expiry-user', res as unknown as Response, 50);
    expect(res.ended).toBe(false);
    await new Promise((r) => setTimeout(r, 120));
    expect(res.ended).toBe(true);
    expect(openStreams('stream-expiry-user')).toBe(0);
  });

  it('the stream endpoint needs a signed-in user', async () => {
    expect((await request(app).get('/api/notifications/stream')).status).toBe(401);
  });
});
