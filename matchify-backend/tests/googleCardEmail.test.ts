// Sign in with Google, card top-ups through Stripe Checkout (against a local fake Stripe), and notification emails.
import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setGoogleVerifier, type GoogleProfile } from '../src/auth/google.js';
import { config } from '../src/config.js';
import { setMailer } from '../src/mail.js';
import { sendNotificationEmails } from '../src/notifications/email.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const key = () => crypto.randomUUID();
const original = { google: config.GOOGLE_CLIENT_ID, stripe: config.STRIPE_SECRET_KEY, url: config.STRIPE_API_URL, hook: config.STRIPE_WEBHOOK_SECRET, mail: config.MAIL_MODE };

// ------------------------------------------------------------------ fake Google: "valid:<sub>:<email>:<name>"
const fakeGoogle = async (credential: string, clientId: string): Promise<GoogleProfile | null> => {
  if (clientId !== 'test-client.apps.googleusercontent.com') return null;
  const [kind, sub, email, name] = credential.split('|');
  if (kind !== 'valid' || !sub || !email) return null;
  return { sub, email, name: name ?? 'Google Player' };
};
const token = (sub: string, email: string, name = 'Ayesha Malik') => `valid|${sub}|${email}|${name}|padding-for-length`;

// ------------------------------------------------------------------ fake Stripe
interface FakeSession { id: string; url: string; status: string; payment_status: string; amount_total: number; currency: string; client_reference_id: string; metadata: Record<string, string> }
const sessions = new Map<string, FakeSession>();
let stripe: Server;
let created = 0;

beforeAll(async () => {
  stripe = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer sk_test_fake') {
        res.writeHead(401).end(JSON.stringify({ error: { message: 'bad key' } }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/checkout/sessions') {
        const p = new URLSearchParams(body);
        const id = `cs_test_${String(++created).padStart(10, '0')}`;
        const s: FakeSession = {
          id,
          url: `https://checkout.stripe.test/${id}`,
          status: 'open',
          payment_status: 'unpaid',
          amount_total: Number(p.get('line_items[0][price_data][unit_amount]')),
          currency: p.get('line_items[0][price_data][currency]')!,
          client_reference_id: p.get('client_reference_id')!,
          metadata: { user_id: p.get('metadata[user_id]')!, purpose: 'wallet_topup' },
        };
        sessions.set(id, s);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(s));
        return;
      }
      const m = req.url?.match(/^\/v1\/checkout\/sessions\/(.+)$/);
      if (req.method === 'GET' && m && sessions.has(decodeURIComponent(m[1]!))) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(sessions.get(decodeURIComponent(m[1]!))));
        return;
      }
      res.writeHead(404).end(JSON.stringify({ error: { message: 'not found' } }));
    });
  });
  await new Promise<void>((r) => stripe.listen(0, '127.0.0.1', r));
  setGoogleVerifier(fakeGoogle);
});

afterAll(async () => {
  Object.assign(config, { GOOGLE_CLIENT_ID: original.google, STRIPE_SECRET_KEY: original.stripe, STRIPE_API_URL: original.url, STRIPE_WEBHOOK_SECRET: original.hook, MAIL_MODE: original.mail });
  setGoogleVerifier(null);
  await new Promise((r) => stripe.close(r));
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

beforeEach(() => {
  Object.assign(config, { GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_API_URL: `http://127.0.0.1:${(stripe.address() as AddressInfo).port}`, STRIPE_WEBHOOK_SECRET: 'whsec_test' });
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

  it('existing password account with the same email: links Google and confirms the email', async () => {
    const user = await register(uniqueUser({ role: 'ground_owner' }));
    expect(user.user.email_verified).toBe(false);
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-link`, user.email) });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.user.id, role: 'ground_owner', email_verified: true, google_only: false });
    // A different Google account can't take over the linked email.
    const other = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-other`, user.email) });
    expect(other.status).toBe(409);
  });

  it('a suspended account is refused', async () => {
    const user = await register();
    await pool.query(`UPDATE users SET is_active = false, suspended_at = now(), suspension_reason = 'Abuse' WHERE user_id = $1`, [user.user.id]);
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-susp`, user.email) });
    expect(res.status).toBe(403);
  });

  it('a Google email outside the approved providers is refused for new accounts', async () => {
    const res = await request(app).post('/api/auth/google').send({ credential: token(`g-${n()}-dom`, `x.${n()}@mailinator.com`) });
    expect(res.status).toBe(422);
  });
});

describe('Card top-ups through Stripe Checkout', () => {
  it('is off without a key', async () => {
    config.STRIPE_SECRET_KEY = '';
    const p = await register();
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.cardPayments).toBe(false);
    expect((await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, idempotency_key: key() })).status).toBe(503);
  });

  it('pays, credits the wallet once, and ignores the webhook repeat', async () => {
    const p = await register();
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.cardPayments).toBe(true);

    const start = await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 2500, return_path: '/book/12?court=3&date=2026-12-20&slot=9', idempotency_key: key() });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    expect(start.body.url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    const id = start.body.checkoutId as string;
    expect(sessions.get(id)!.amount_total).toBe(250000); // paisa
    expect(sessions.get(id)!.currency).toBe('pkr');

    // Back before paying: nothing is added.
    const open = await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: id });
    expect(open.body).toMatchObject({ status: 'open', credited: false, balance: 0 });

    sessions.get(id)!.payment_status = 'paid';
    sessions.get(id)!.status = 'complete';
    const paid = await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: id });
    expect(paid.body).toMatchObject({ status: 'paid', credited: true, amount: 2500, balance: 2500 });
    const twice = await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: id });
    expect(twice.body).toMatchObject({ status: 'paid', credited: false, balance: 2500 });

    // Stripe's webhook for the same checkout changes nothing.
    const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: sessions.get(id) } });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', 'whsec_test').update(`${t}.${payload}`).digest('hex');
    const hook = await request(app).post('/api/payments/stripe/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', `t=${t},v1=${sig}`).send(payload);
    expect(hook.status).toBe(200);
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.balance).toBe(2500);

    // The ledger shows one card top-up.
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id = $1 AND type = 'topup'`, [p.user.id]);
    expect(rows[0].n).toBe(1);

    // Someone else can't confirm it.
    const other = await register();
    expect((await request(app).post('/api/wallet/card-checkout/confirm').set(as(other.token)).send({ checkout_id: id })).status).toBe(404);
  });

  it('the webhook alone credits a player who never came back', async () => {
    const p = await register();
    const start = await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, idempotency_key: key() });
    const s = sessions.get(start.body.checkoutId)!;
    Object.assign(s, { payment_status: 'paid', status: 'complete' });
    const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: s } });
    const t = Math.floor(Date.now() / 1000);
    const good = createHmac('sha256', 'whsec_test').update(`${t}.${payload}`).digest('hex');
    const forged = await request(app).post('/api/payments/stripe/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', `t=${t},v1=${'0'.repeat(64)}`).send(payload);
    expect(forged.status).toBe(400);
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.balance).toBe(0);
    await request(app).post('/api/payments/stripe/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', `t=${t},v1=${good}`).send(payload).expect(200);
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.balance).toBe(1000);
  });

  it('a session whose amount was changed is never credited', async () => {
    const p = await register();
    const start = await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, idempotency_key: key() });
    Object.assign(sessions.get(start.body.checkoutId)!, { payment_status: 'paid', status: 'complete', amount_total: 100 });
    const res = await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: start.body.checkoutId });
    expect(res.body).toMatchObject({ status: 'failed', credited: false, balance: 0 });
  });

  it('refuses amounts out of range and return addresses on other sites', async () => {
    const p = await register();
    expect((await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 100, idempotency_key: key() })).status).toBe(400);
    expect((await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, return_path: '//evil.example', idempotency_key: key() })).status).toBe(400);
    expect((await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 1000, return_path: 'https://evil.example', idempotency_key: key() })).status).toBe(400);
  });

  it('card money then pays for a real booking from the wallet', async () => {
    const owner = await register(uniqueUser({ role: 'ground_owner' }));
    const admin = await register();
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
    const g = await request(app).post('/api/grounds').set(as(owner.token)).send({ name: 'Card Test Arena', description: '', address: 'Main Road', city: 'F-7, Islamabad', latitude: 33.72, longitude: 73.05, phone: '051 1112222', email: 'v@v.pk', sportIds: ['sport_futsal'], status: 'active' });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    const c = await request(app).post('/api/courts').set(as(owner.token)).send({ facilityId: g.body.id, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin.token)).send({ decision: 'approved' }).expect(200);
    const { rows: d } = await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 2, 'YYYY-MM-DD') AS d`);
    const slot = await request(app).post('/api/slots').set(as(owner.token)).send({ court_id: c.body.id, date: d[0]!.d, start_time: '18:00', end_time: '19:00', price: 3000 });
    expect(slot.status, JSON.stringify(slot.body)).toBe(201);

    const p = await register();
    const start = await request(app).post('/api/wallet/card-checkout').set(as(p.token)).send({ amount: 3000, idempotency_key: key() });
    Object.assign(sessions.get(start.body.checkoutId)!, { payment_status: 'paid', status: 'complete' });
    await request(app).post('/api/wallet/card-checkout/confirm').set(as(p.token)).send({ checkout_id: start.body.checkoutId }).expect(200);

    const booking = await request(app).post('/api/bookings').set(as(p.token)).send({ slot_id: slot.body.id, payment_method: 'wallet', idempotency_key: key() });
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    expect(booking.body.booking.payment.status).toBe('paid');
    expect((await request(app).get('/api/wallet').set(as(p.token))).body.balance).toBe(0);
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
