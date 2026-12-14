// Sign in with Google, the retired card top-ups, and notification emails.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setGoogleVerifier, type GoogleProfile } from '../src/auth/google.js';
import { config } from '../src/config.js';
import { setMailer } from '../src/mail.js';
import { sendNotificationEmails } from '../src/notifications/email.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const key = () => crypto.randomUUID();
const original = { google: config.GOOGLE_CLIENT_ID, mail: config.MAIL_MODE };

// ------------------------------------------------------------------ fake Google: "<kind>|<sub>|<email>|<name>"
// kind "valid": an address Google controls (Gmail / Workspace). "foreign": another provider's address on a Google account.
const fakeGoogle = async (credential: string, clientId: string): Promise<GoogleProfile | null> => {
  if (clientId !== 'test-client.apps.googleusercontent.com') return null;
  const [kind, sub, email, name] = credential.split('|');
  if ((kind !== 'valid' && kind !== 'foreign') || !sub || !email) return null;
  return { sub, email, name: name ?? 'Google Player', emailAuthoritative: kind === 'valid' };
};
const token = (sub: string, email: string, name = 'Ayesha Malik') => `valid|${sub}|${email}|${name}|padding-for-length`;
const foreignToken = (sub: string, email: string, name = 'Ayesha Malik') => `foreign|${sub}|${email}|${name}|padding-for-length`;

beforeAll(() => {
  setGoogleVerifier(fakeGoogle);
});

afterAll(async () => {
  Object.assign(config, { GOOGLE_CLIENT_ID: original.google, MAIL_MODE: original.mail });
  setGoogleVerifier(null);
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

beforeEach(() => {
  Object.assign(config, { GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com' });
});

const n = () => String(Date.now()).slice(-7);

describe('Sign in with Google', () => {
  it('is off, and says so, without a client ID', async () => {
    config.GOOGLE_CLIENT_ID = '';
    expect((await request(app).get('/api/auth/providers')).body).toEqual({ google: null });
    expect((await request(app).post('/api/auth/google').send({ credential: token('1', 'a@matchify.test') })).status).toBe(503);
  });

  it('lists the client ID for the web app', async () => {
    expect((await request(app).get('/api/auth/providers')).body).toEqual({ google: { clientId: 'test-client.apps.googleusercontent.com' } });
  });

  it('refuses a token Google did not sign', async () => {
    const res = await request(app).post('/api/auth/google').send({ credential: 'forged|1|x@matchify.test|X|padding-padding' });
    expect(res.status).toBe(401);
  });

  it('new account: asks for role and phone, then creates a verified account with no password', async () => {
    const email = `ayesha.${n()}@matchify.test`;
    const sub = `g-${n()}-new`;
    const first = await request(app).post('/api/auth/google').send({ credential: token(sub, email) });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ needsSignup: true, email, full_name: 'Ayesha Malik' });

    const phone = `0301${n()}`;
    const second = await request(app).post('/api/auth/google').send({ credential: token(sub, email), role: 'player', phone });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.user).toMatchObject({ email, role: 'player', email_verified: true, google_only: true, full_name: 'Ayesha Malik' });
    expect(second.body.token).toBeTruthy();
    expect(String(second.headers['set-cookie'])).toContain('mf_refresh=');

    // No password can sign in to it.
    expect((await request(app).post('/api/auth/login').send({ email, password: '!google-sign-in' })).status).toBe(401);
    // Signing in with Google again finds the same account.
    const again = await request(app).post('/api/auth/google').send({ credential: token(sub, email) });
    expect(again.status).toBe(200);
    expect(again.body.user.id).toBe(second.body.user.id);

    // It can set a password without a current one, then sign in with it.
    const set = await request(app).post('/api/auth/change-password').set(as(again.body.token)).send({ new_password: 'Strong#Pass9' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email, password: 'Strong#Pass9' })).status).toBe(200);
  });

  it('a number already registered is refused with a field error', async () => {
    const existing = await register();
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-dup`, `dup.${n()}@matchify.test`), role: 'player', phone: existing.phone });
    expect(res.status).toBe(409);
    expect(res.body.errors.phone).toBeTruthy();
  });

  it('existing verified password account with the same email: links Google and keeps the password', async () => {
    const user = await register(uniqueUser({ role: 'ground_owner' }));
    await pool.query('UPDATE users SET email_verified = true WHERE user_id = $1', [user.user.id]);
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-link`, user.email) });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.user.id, role: 'ground_owner', email_verified: true, google_only: false });
    expect((await request(app).post('/api/auth/login').send({ email: user.email, password: user.password })).status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(as(user.token))).status).toBe(200);
    // A different Google account can't take over the linked email.
    const other = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-other`, user.email) });
    expect(other.status).toBe(409);
  });

  it('an unverified account someone else may have registered: Google links it, and the old password and sessions stop working', async () => {
    const squatter = await register(uniqueUser({ role: 'player' }));
    expect(squatter.user.email_verified).toBe(false);
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-owner`, squatter.email) });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: squatter.user.id, email_verified: true, google_only: true });
    expect((await request(app).post('/api/auth/login').send({ email: squatter.email, password: squatter.password })).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(as(squatter.token))).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set(as(res.body.token))).status).toBe(200);
  });

  it('a suspended account is refused', async () => {
    const user = await register();
    await pool.query(`UPDATE users SET is_active = false, suspended_at = now(), suspension_reason = 'Abuse' WHERE user_id = $1`, [user.user.id]);
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-susp`, user.email) });
    expect(res.status).toBe(403);
  });

  it('an address Google does not control is never linked to an existing account by email alone', async () => {
    const owner = await register(uniqueUser({ role: 'player' }));
    await pool.query('UPDATE users SET email_verified = true WHERE user_id = $1', [owner.user.id]);
    const res = await request(app).post('/api/auth/google').send({ credential: foreignToken(`g-${n()}-foreign`, owner.email) });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Sign in with your email and password/);
    expect(res.body.token).toBeUndefined();
    // Nothing changed: no Google link, the password and the old session still work.
    const { rows } = await pool.query('SELECT google_sub FROM users WHERE user_id = $1', [owner.user.id]);
    expect(rows[0].google_sub).toBeNull();
    expect((await request(app).post('/api/auth/login').send({ email: owner.email, password: owner.password })).status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(as(owner.token))).status).toBe(200);
  });

  it('an address Google does not control cannot take over an unverified account either', async () => {
    const squatter = await register(uniqueUser({ role: 'player' }));
    const res = await request(app).post('/api/auth/google').send({ credential: foreignToken(`g-${n()}-foreign2`, squatter.email) });
    expect(res.status).toBe(409);
    expect((await request(app).post('/api/auth/login').send({ email: squatter.email, password: squatter.password })).status).toBe(200);
  });

  it('an address Google does not control can still start a brand-new account', async () => {
    const email = `new.${n()}@matchify.test`;
    const res = await request(app).post('/api/auth/google').send({ credential: foreignToken(`g-${n()}-fresh`, email) });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ needsSignup: true, email });
  });

  it('once linked, that Google account signs in by its id even with an address Google does not control', async () => {
    const email = `linked.${n()}@matchify.test`;
    const sub = `g-${n()}-byid`;
    const created = await request(app).post('/api/auth/google').send({ credential: foreignToken(sub, email), role: 'player', phone: `0302${n()}` });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const again = await request(app).post('/api/auth/google').send({ credential: foreignToken(sub, email) });
    expect(again.status).toBe(200);
    expect(again.body.user.id).toBe(created.body.user.id);
  });

  it('rejects a missing, short or oversized credential and unknown fields before asking Google', async () => {
    expect((await request(app).post('/api/auth/google').send({})).status).toBe(400);
    expect((await request(app).post('/api/auth/google').send({ credential: 'short' })).status).toBe(400);
    expect((await request(app).post('/api/auth/google').send({ credential: 'x'.repeat(5000) })).status).toBe(400);
    expect((await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-extra`, `e.${n()}@matchify.test`), role: 'admin', phone: `0303${n()}` })).status).toBe(400);
    expect((await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-x2`, `e2.${n()}@matchify.test`), email: 'someone@else.test' })).status).toBe(400);
  });

  it('a Google email outside the approved providers is refused for new accounts', async () => {
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-dom`, `x.${n()}@mailinator.com`) });
    expect(res.status).toBe(422);
  });
});

describe('Card payments (retired)', () => {
  it('starting, confirming or a webhook all answer 410 with where to pay instead', async () => {
    const p = await register();
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.cardPayments).toBe(false);
    const start = await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, idempotency_key: key() });
    expect(start.status).toBe(410);
    expect(start.body.message).toMatch(/bank transfer/);
    expect((await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: 'cs_1' })).status).toBe(410);
    expect((await request(app).post('/api/payments/stripe/webhook').set('Content-Type', 'application/json').send('{}')).status).toBe(410);
  });
});

describe('Notification emails', () => {
  it('emails new notifications once, honouring each user’s email settings', async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    setMailer({ async sendPasswordReset() {}, async send(to, subject, text) { sent.push({ to, subject, text }); } });
    config.MAIL_MODE = 'log';
    try {
      // Test files share one database: anything earlier tests left counts as already handled.
      await pool.query('UPDATE notifications SET emailed_at = now() WHERE emailed_at IS NULL');
      const a = await register();
      const b = await register();
      // b turns booking emails off.
      const prefs = await request(app).get('/api/users/me/notification-preferences').set(as(b.token));
      const body = { ...prefs.body, categories: { ...prefs.body.categories, booking: { ...prefs.body.categories.booking, email: false } } };
      await request(app).put('/api/users/me/notification-preferences').set(as(b.token)).send(body).expect(200);

      for (const u of [a, b]) {
        await pool.query(`INSERT INTO notifications (user_id, notification_type, title, message) VALUES ($1, 'booking', 'Booking confirmed', 'Your booking is confirmed.')`, [u.user.id]);
      }
      await sendNotificationEmails();
      const mine = sent.filter((m) => (m.to === a.email || m.to === b.email) && m.subject === 'Matchify: Booking confirmed');
      expect(mine.map((m) => m.to)).toEqual([a.email]);
      expect(mine[0]!.subject).toBe('Matchify: Booking confirmed');
      expect(mine[0]!.text).toContain('http://localhost:5173/notifications');
      sent.length = 0;
      await sendNotificationEmails();
      expect(sent.filter((m) => m.to === a.email)).toHaveLength(0);
    } finally {
      config.MAIL_MODE = original.mail;
    }
  });
});
