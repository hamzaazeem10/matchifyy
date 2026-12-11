import express from 'express';
import jwt from 'jsonwebtoken';
import { afterAll, describe, expect, it } from 'vitest';
import { requireAuth, requireRole } from '../src/auth/middleware.js';
import { primaryRole } from '../src/auth/roles.js';
import { errorHandler } from '../src/errors.js';
import { setMailer } from '../src/mail.js';
import { app, cookieHeader, pool, refreshCookie, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

describe('register', () => {
  it('creates a player, returns a session and sets an httpOnly refresh cookie', async () => {
    const body = uniqueUser({ email: 'Saad.Ahmed@Matchify.Test', full_name: '  Saad   Ahmed ' });
    const res = await request(app).post('/api/auth/register').send(body);

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ full_name: 'Saad Ahmed', email: 'saad.ahmed@matchify.test', role: 'player' });
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).not.toHaveProperty('password_hash');

    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('mf_refresh='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const { rows } = await pool.query('SELECT first_name, last_name, phone, password_hash FROM users WHERE email = $1', [
      'saad.ahmed@matchify.test',
    ]);
    expect(rows[0]).toMatchObject({ first_name: 'Saad', last_name: 'Ahmed' });
    expect(rows[0].phone).toMatch(/^\+923\d{9}$/);
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('gives a team captain both the captain and player roles', async () => {
    const captain = await register(uniqueUser({ role: 'team_captain' }));
    expect(captain.user.role).toBe('team_captain');
    const { rows } = await pool.query(
      'SELECT r.role_name FROM user_roles ur JOIN roles r USING (role_id) WHERE ur.user_id = $1 ORDER BY 1',
      [captain.user.id],
    );
    expect(rows.map((r) => r.role_name)).toEqual(['Player', 'Team Captain']);
  });

  it('refuses admin self-registration', async () => {
    const res = await request(app).post('/api/auth/register').send(uniqueUser({ role: 'admin' }));
    expect(res.status).toBe(400);
  });

  it('rejects a duplicate email regardless of case', async () => {
    const first = await register();
    const res = await request(app)
      .post('/api/auth/register')
      .send(uniqueUser({ email: first.email.toUpperCase() }));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already exists/);
  });

  it('rejects a phone number already stored in an older format', async () => {
    const legacy = uniqueUser();
    await pool.query(`INSERT INTO users (first_name, email, phone, password_hash) VALUES ('Legacy', $1, '03215550001', 'x')`, [legacy.email]);
    const res = await request(app).post('/api/auth/register').send(uniqueUser({ phone: '+92 321 5550001' }));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/mobile number/);
  });

  it('validates fields and reports them by name', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ full_name: 'Al', email: 'not-an-email', phone: '12345', password: 'password', role: 'player' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['email', 'full_name', 'password', 'phone']);
  });

  it('applies the same password rule as the web app', async () => {
    const weak = await request(app).post('/api/auth/register').send(uniqueUser({ password: 'abcdefgh1' }));
    expect(weak.status).toBe(400);
    const digitsAndSymbol = await request(app).post('/api/auth/register').send(uniqueUser({ password: '12345678!' }));
    expect(digitsAndSymbol.status).toBe(201);
  });
});

describe('login', () => {
  it('signs in with the right password, ignoring email case', async () => {
    const user = await register();
    const res = await request(app).post('/api/auth/login').send({ email: user.email.toUpperCase(), password: user.password });
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(user.user.id);
    expect((await me(res.body.token)).body.email).toBe(user.email);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const user = await register();
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Wrong#Pass1' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@matchify.test', password: 'Wrong#Pass1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('blocks suspended accounts, and only after the password is verified', async () => {
    const user = await register();
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [user.user.id]);
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Wrong#Pass1' });
    expect(wrong.status).toBe(401);
    const right = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
    expect(right.status).toBe(403);
    expect(right.body.message).toMatch(/suspended or deactivated/);
  });
});

describe('access tokens', () => {
  it('rejects missing, tampered and foreign-signed tokens', async () => {
    const user = await register();
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await me(`${user.token}x`)).status).toBe(401);
    const forged = jwt.sign({ sid: 'x' }, 'some-other-secret-of-sufficient-length!!', {
      subject: user.user.id,
      issuer: 'matchify-api',
      audience: 'matchify-web',
    });
    expect((await me(forged)).status).toBe(401);
  });

  it('stops working as soon as the account is suspended', async () => {
    const user = await register();
    expect((await me(user.token)).status).toBe(200);
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [user.user.id]);
    const res = await me(user.token);
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/session has ended/);
  });

  it('reads the role from the database, so a role change applies immediately', async () => {
    const user = await register();
    await pool.query(
      `INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Ground Owner'`,
      [user.user.id],
    );
    expect((await me(user.token)).body.role).toBe('ground_owner');
  });
});

describe('refresh and logout', () => {
  it('rotates the refresh token and refuses the old one', async () => {
    const user = await register();
    const first = await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    expect(first.status).toBe(200);
    expect((await me(first.body.token)).status).toBe(200);
    const rotated = refreshCookie(first);
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(user.refresh);

    // Right away, the old token is another tab refreshing at the same moment: refused, but nothing is revoked or cleared.
    const replay = await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    expect(replay.status).toBe(409);
    expect(refreshCookie(replay)).toBeNull();
    expect((await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(rotated!))).status).toBe(200);
  });

  it('refuses a refresh without a cookie', async () => {
    expect((await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web')).status).toBe(401);
  });

  it('logout ends the session for the access token too', async () => {
    const user = await register();
    const out = await request(app).post('/api/auth/logout').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    expect(out.status).toBe(204);
    expect((await me(user.token)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh))).status).toBe(401);
  });
});

describe('password reset', () => {
  const sent: { to: string; link: string }[] = [];
  setMailer({
    async sendPasswordReset(to, _name, link) {
      sent.push({ to, link });
    },
  });

  it('answers identically for unknown emails and sends nothing', async () => {
    const before = sent.length;
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@matchify.test' });
    expect(res.status).toBe(200);
    expect(sent.length).toBe(before);
  });

  it('resets the password once, signs out every device, and the link cannot be reused', async () => {
    const user = await register();
    const res = await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    expect(res.status).toBe(200);
    const mail = sent.find((m) => m.to === user.email)!;
    expect(mail.link).toMatch(/^http:\/\/localhost:5173\/reset-password\?token=/);
    const token = decodeURIComponent(new URL(mail.link).searchParams.get('token')!);

    const { rows } = await pool.query('SELECT password_reset_token_hash FROM users WHERE user_id = $1', [user.user.id]);
    expect(rows[0].password_reset_token_hash).not.toBe(token); // only the hash is stored

    const reset = await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'New#Strong2' });
    expect(reset.status).toBe(200);
    expect((await me(user.token)).status).toBe(401);

    const oldLogin = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post('/api/auth/login').send({ email: user.email, password: 'New#Strong2' });
    expect(newLogin.status).toBe(200);

    const again = await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'Another#Pass3' });
    expect(again.status).toBe(400);
  });

  it('refuses an expired link', async () => {
    const user = await register();
    await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    const token = decodeURIComponent(new URL(sent.find((m) => m.to === user.email)!.link).searchParams.get('token')!);
    await pool.query(`UPDATE users SET password_reset_expires = now() - interval '1 minute' WHERE user_id = $1`, [user.user.id]);
    const res = await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'New#Strong2' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/);
  });
});

describe('change password and sessions', () => {
  it('needs the current password, keeps this device and signs out the others', async () => {
    const user = await register();
    const other = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });

    const wrong = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ current_password: 'Nope#Nope1', new_password: 'New#Strong2' });
    expect(wrong.status).toBe(400);

    const ok = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ current_password: user.password, new_password: 'New#Strong2' });
    expect(ok.status).toBe(200);
    expect((await me(user.token)).status).toBe(200);
    expect((await me(other.body.token)).status).toBe(401);
  });

  it('lists sessions, marks the current one and revokes another', async () => {
    const user = await register();
    const second = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')
      .send({ email: user.email, password: user.password });

    const list = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${user.token}`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    const current = list.body.find((s: { current: boolean }) => s.current);
    const otherSession = list.body.find((s: { current: boolean }) => !s.current);
    expect(otherSession.device).toBe('Chrome on Android');

    const self = await request(app).delete(`/api/auth/sessions/${current.id}`).set('Authorization', `Bearer ${user.token}`);
    expect(self.status).toBe(400);

    const revoke = await request(app).delete(`/api/auth/sessions/${otherSession.id}`).set('Authorization', `Bearer ${user.token}`);
    expect(revoke.status).toBe(200);
    expect((await me(second.body.token)).status).toBe(401);

    const again = await request(app).delete(`/api/auth/sessions/${otherSession.id}`).set('Authorization', `Bearer ${user.token}`);
    expect(again.status).toBe(404);
  });

  it("cannot revoke someone else's session", async () => {
    const alice = await register();
    const bob = await register();
    const bobSessions = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${bob.token}`);
    const res = await request(app).delete(`/api/auth/sessions/${bobSessions.body[0].id}`).set('Authorization', `Bearer ${alice.token}`);
    expect(res.status).toBe(404);
    expect((await me(bob.token)).status).toBe(200);
  });
});

describe('profile', () => {
  it('reads and updates the profile', async () => {
    const user = await register();
    const auth = { Authorization: `Bearer ${user.token}` };
    const got = await request(app).get('/api/users/me').set(auth);
    expect(got.body).toMatchObject({ id: user.user.id, email: user.email, role: 'player' });

    const updated = await request(app).patch('/api/users/me').set(auth).send({ full_name: 'Usman Raza', phone: '0333 1112223' });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ fullName: 'Usman Raza', phone: '+923331112223' });
  });

  it("refuses another user's phone number", async () => {
    const a = await register();
    const b = await register();
    const res = await request(app).patch('/api/users/me').set('Authorization', `Bearer ${b.token}`).send({ full_name: 'Bilal Khan', phone: a.phone });
    expect(res.status).toBe(409);
  });

  it('deactivates after confirming the email, and the account can no longer sign in', async () => {
    const user = await register();
    const auth = { Authorization: `Bearer ${user.token}` };
    expect((await request(app).post('/api/users/me/deactivate').set(auth).send({ confirm_email: 'other@matchify.test' })).status).toBe(400);
    expect((await request(app).post('/api/users/me/deactivate').set(auth).send({ confirm_email: user.email })).status).toBe(200);
    expect((await me(user.token)).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: user.email, password: user.password })).status).toBe(403);
  });

  it('stops a ground owner with upcoming bookings from deactivating', async () => {
    const owner = await register(uniqueUser({ role: 'ground_owner' }));
    const player = await register();
    const { rows: g } = await pool.query(
      `INSERT INTO grounds (owner_id, ground_name, address, city, latitude, longitude)
       VALUES ($1, 'Clifton Indoor Sports Arena', 'Block 5', 'Karachi', 24.81, 67.03) RETURNING ground_id`,
      [owner.user.id],
    );
    const { rows: c } = await pool.query(
      `INSERT INTO courts (ground_id, sport_id, court_name, price_per_hour)
       SELECT $1, sport_id, 'Court 1', 1500 FROM sports WHERE sport_name = 'Badminton' RETURNING court_id`,
      [g[0].ground_id],
    );
    const { rows: s } = await pool.query(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price)
       VALUES ($1, (app_now() + interval '3 days')::date, '18:00', '19:00', 1500) RETURNING slot_id`,
      [c[0].court_id],
    );
    await pool.query('SELECT * FROM create_booking($1, $2)', [player.user.id, s[0].slot_id]);

    const res = await request(app)
      .post('/api/users/me/deactivate')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ confirm_email: owner.email });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/1 upcoming booking/);
  });
});

describe('roles', () => {
  it('picks the most privileged role for the web app', () => {
    expect(primaryRole(['Player', 'Team Captain'])).toBe('team_captain');
    expect(primaryRole(['player', 'Admin'])).toBe('admin');
    expect(primaryRole(['ground_owner'])).toBe('ground_owner');
    expect(primaryRole([])).toBe('player');
  });

  it('requireRole lets the right role through and returns 403 otherwise', async () => {
    const guarded = express();
    guarded.get('/owner-only', requireAuth, requireRole('ground_owner'), (_req, res) => {
      res.json({ ok: true });
    });
    guarded.use(errorHandler);

    const player = await register();
    const owner = await register(uniqueUser({ role: 'ground_owner' }));
    expect((await request(guarded).get('/owner-only').set('Authorization', `Bearer ${player.token}`)).status).toBe(403);
    expect((await request(guarded).get('/owner-only').set('Authorization', `Bearer ${owner.token}`)).status).toBe(200);
  });
});

describe('errors', () => {
  it('returns JSON for unknown endpoints and malformed bodies', async () => {
    const missing = await request(app).get('/api/nope');
    expect(missing.status).toBe(404);
    expect(missing.body.message).toMatch(/No endpoint/);
    const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/not valid JSON/);
  });

  it('reports health', async () => {
    expect((await request(app).get('/api/health')).body).toEqual({ status: 'ok' });
  });
});
