// The Android app's sessions: refresh token in the body (never a cookie), rotation, lost answers, reuse and sign-out.
import { afterAll, describe, expect, it } from 'vitest';
import { app, cookieHeader, pool, refreshCookie, register, request, uniqueUser } from './helpers.js';

const UA = 'MatchifyApp/1.0.0 (Android 15; Pixel 8)';
const mobile = (path: string) => request(app).post(`/api/auth${path}`).set('X-Matchify-Client', 'mobile').set('User-Agent', UA);
const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

async function signUp() {
  const body = uniqueUser();
  const res = await mobile('/register').send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...body, res, token: res.body.token as string, refresh: res.body.refresh_token as string };
}

/** Moves the session's last rotation into the past. */
const age = (token: string, minutes: number) =>
  pool.query(`UPDATE user_sessions SET rotated_at = now() - make_interval(mins => $2) WHERE session_id = ($1::jsonb->>'sid')::uuid`, [
    Buffer.from(token.split('.')[1]!, 'base64url').toString(),
    minutes,
  ]);

afterAll(async () => {
  await pool.end();
});

describe('mobile sign-up and sign-in', () => {
  it('returns the refresh token in the body, sets no cookie, and stores only its hash', async () => {
    const user = await signUp();
    expect(user.refresh).toMatch(/^[\w-]{43}$/);
    expect(user.res.headers['set-cookie']).toBeUndefined();
    const { rowCount } = await pool.query('SELECT 1 FROM user_sessions WHERE refresh_token_hash = $1', [user.refresh]);
    expect(rowCount).toBe(0);

    const login = await mobile('/login').send({ email: user.email, password: user.password, remember: true });
    expect(login.status).toBe(200);
    expect(login.body.refresh_token).toBeTruthy();
    expect((await me(login.body.token)).body.email).toBe(user.email);
  });

  it('never puts the refresh token in the body for the website', async () => {
    const user = uniqueUser();
    const res = await request(app).post('/api/auth/register').set('X-Matchify-Client', 'web').send(user);
    expect(res.status).toBe(201);
    expect(res.body.refresh_token).toBeUndefined();
    expect(refreshCookie(res)).toBeTruthy();
  });

  it('is the same account on the website and in the app', async () => {
    const web = await register();
    const login = await mobile('/login').send({ email: web.email, password: web.password });
    expect(login.body.user.id).toBe(web.user.id);
  });

  it('shows the phone in the list of signed-in devices', async () => {
    const user = await signUp();
    const res = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${user.token}`);
    expect(res.body[0]).toMatchObject({ device: 'Matchify app on Pixel 8', current: true });
  });
});

describe('mobile refresh', () => {
  it('swaps the token for a new one', async () => {
    const user = await signUp();
    const res = await mobile('/refresh').send({ refresh_token: user.refresh });
    expect(res.status).toBe(200);
    expect(res.body.refresh_token).not.toBe(user.refresh);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await me(res.body.token)).status).toBe(200);
    expect((await mobile('/refresh').send({ refresh_token: res.body.refresh_token })).status).toBe(200);
  });

  it('gives the same answer again when the first one was lost on the way', async () => {
    const user = await signUp();
    const first = await mobile('/refresh').send({ refresh_token: user.refresh });
    await age(user.token, 5);
    const again = await mobile('/refresh').send({ refresh_token: user.refresh });
    expect(again.status).toBe(200);
    expect(again.body.refresh_token).toBe(first.body.refresh_token);
  });

  it('ends the session when an old token is replayed later', async () => {
    const user = await signUp();
    const first = await mobile('/refresh').send({ refresh_token: user.refresh });
    await age(user.token, 11);
    expect((await mobile('/refresh').send({ refresh_token: user.refresh })).status).toBe(401);
    expect((await mobile('/refresh').send({ refresh_token: first.body.refresh_token })).status).toBe(401);
    expect((await me(first.body.token)).status).toBe(401);
  });

  it('refuses a token two steps old', async () => {
    const user = await signUp();
    const first = await mobile('/refresh').send({ refresh_token: user.refresh });
    await mobile('/refresh').send({ refresh_token: first.body.refresh_token });
    expect((await mobile('/refresh').send({ refresh_token: user.refresh })).status).toBe(401);
  });

  it('refuses a missing, malformed or made-up token with 401', async () => {
    for (const body of [{}, { refresh_token: '' }, { refresh_token: 42 }, { refresh_token: 'x'.repeat(43) }, { refresh_token: 'x'.repeat(5000) }]) {
      expect((await mobile('/refresh').send(body)).status).toBe(401);
    }
  });

  it('never hands the website’s cookie session to a request that claims to be the app', async () => {
    const web = await register();
    const res = await mobile('/refresh').set('Cookie', cookieHeader(web.refresh)).send({});
    expect(res.status).toBe(401);
    expect(res.body.refresh_token).toBeUndefined();
    // and the website's session is untouched
    expect((await me(web.token)).status).toBe(200);
  });

  it('stops working for a deactivated account', async () => {
    const user = await signUp();
    await pool.query('UPDATE users SET is_active = false WHERE lower(email) = lower($1)', [user.email]);
    expect((await mobile('/refresh').send({ refresh_token: user.refresh })).status).toBe(401);
  });
});

describe('mobile sign-out', () => {
  it('ends the session at once', async () => {
    const user = await signUp();
    expect((await mobile('/logout').send({ refresh_token: user.refresh })).status).toBe(204);
    expect((await me(user.token)).status).toBe(401);
    expect((await mobile('/refresh').send({ refresh_token: user.refresh })).status).toBe(401);
  });

  it('also ends it when the app only holds the token before the last refresh', async () => {
    const user = await signUp();
    const lost = await mobile('/refresh').send({ refresh_token: user.refresh });
    expect((await mobile('/logout').send({ refresh_token: user.refresh })).status).toBe(204);
    expect((await me(lost.body.token)).status).toBe(401);
  });

  it('answers 204 to a token it doesn’t know', async () => {
    expect((await mobile('/logout').send({})).status).toBe(204);
  });
});
