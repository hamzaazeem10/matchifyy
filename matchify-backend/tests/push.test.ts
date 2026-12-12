// Push notifications to the Android app, against a local stand-in for Google's sign-in and Firebase Cloud Messaging.
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { forgetAccessToken, readServiceAccount } from '../src/notifications/fcm.js';
import { sendDuePushes } from '../src/notifications/push.js';
import { defaultPreferences } from '../src/notifications/routes.js';
import { app, pool, register, request } from './helpers.js';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
interface Sent { token: string; notification: { title: string; body: string }; data: Record<string, string>; android: { priority: string; notification: { channel_id: string } } }
let messages: Sent[] = [];
let signIns = 0;
let answer: { status: number; body?: unknown } = { status: 200 };
const read = async (req: IncomingMessage) => {
  let s = '';
  for await (const c of req) s += c;
  return s;
};
const google = createServer(async (req, res) => {
  const body = await read(req);
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/token') {
    const claims = jwt.verify(new URLSearchParams(body).get('assertion')!, keys.publicKey, { algorithms: ['RS256'] }) as jwt.JwtPayload;
    expect(claims).toMatchObject({ iss: 'push@matchify-test.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/firebase.messaging' });
    signIns++;
    res.end(JSON.stringify({ access_token: 'google-token', expires_in: 3600 }));
    return;
  }
  expect(req.url).toBe('/v1/projects/matchify-test/messages:send');
  expect(req.headers.authorization).toBe('Bearer google-token');
  messages.push(JSON.parse(body).message);
  res.statusCode = answer.status;
  res.end(JSON.stringify(answer.body ?? { name: 'ok' }));
});

const editable = config as { FIREBASE_SERVICE_ACCOUNT: string; FCM_BASE_URL: string };
let key = '';
beforeAll(async () => {
  await new Promise<void>((r) => google.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
  key = JSON.stringify({ project_id: 'matchify-test', client_email: 'push@matchify-test.iam.gserviceaccount.com', private_key: keys.privateKey, token_uri: `${base}/token` });
  editable.FCM_BASE_URL = base;
});
beforeEach(async () => {
  editable.FIREBASE_SERVICE_ACCOUNT = key;
  messages = [];
  answer = { status: 200 };
  await pool.query('DELETE FROM push_outbox');
});
afterAll(async () => {
  google.close();
  await pool.end();
});

let n = 0;
const newToken = () => `fcm-device-token-${Date.now()}-${n++}:APA91b_x`;
const auth = (u: { token: string }) => ({ Authorization: `Bearer ${u.token}` });
async function withDevice(token = newToken()) {
  const user = await register();
  const res = await request(app).put('/api/notifications/devices').set(auth(user)).send({ token });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { ...user, device: token };
}
const notify = (userId: string, type = 'booking', title = 'Booking confirmed', message = 'See you at 7 PM.') =>
  pool.query('SELECT * FROM create_notification($1, $2, $3, $4)', [userId, type, title, message]);
const due = () => pool.query('UPDATE push_outbox SET next_attempt_at = now()');
const queued = async () => (await pool.query('SELECT 1 FROM push_outbox')).rowCount;

describe('registering a phone', () => {
  it('needs a signed-in user and a plausible token', async () => {
    expect((await request(app).put('/api/notifications/devices').send({ token: newToken() })).status).toBe(401);
    const user = await register();
    for (const body of [{}, { token: 'short' }, { token: 'has spaces in it, which is not a token' }, { token: 'x'.repeat(5000) }, { token: newToken(), user_id: 1 }]) {
      expect((await request(app).put('/api/notifications/devices').set(auth(user)).send(body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
  });

  it('moves the phone to whoever signs in on it, with nothing left over for the previous person', async () => {
    const first = await withDevice();
    await notify(first.user.id, 'booking', 'For the first person');
    const second = await withDevice(first.device);
    await notify(first.user.id);
    await notify(second.user.id, 'booking', 'For the second person');
    await due();
    await sendDuePushes();
    expect(messages.map((m) => m.notification.title)).toEqual(['For the second person']);
  });

  it('replaces the token when Firebase gives the phone a new one', async () => {
    const user = await withDevice();
    const next = newToken();
    await request(app).put('/api/notifications/devices').set(auth(user)).send({ token: next });
    await notify(user.user.id);
    await due();
    expect(await sendDuePushes()).toBe(1);
    expect(messages[0]!.token).toBe(next);
  });
});

describe('sending', () => {
  it('sends each notification once, with its channel and where a tap leads', async () => {
    const user = await withDevice();
    await notify(user.user.id, 'payment', 'Refund received', 'PKR 2,000 is back in your wallet.');
    await pool.query(`UPDATE notifications SET link = '/wallet' WHERE user_id = $1`, [user.user.id]);
    await due();
    expect(await sendDuePushes()).toBe(1);
    expect(await sendDuePushes()).toBe(0);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      token: user.device,
      notification: { title: 'Refund received', body: 'PKR 2,000 is back in your wallet.' },
      data: { category: 'payment', path: '/wallet' },
      android: { priority: 'HIGH', notification: { channel_id: 'bookings' } },
    });
    expect(Object.values(messages[0]!.data).every((v) => typeof v === 'string')).toBe(true);
    expect(await queued()).toBe(0);
  });

  it('signs in to Google once and reuses the token', async () => {
    forgetAccessToken();
    signIns = 0;
    const user = await withDevice();
    for (let i = 0; i < 3; i++) {
      await notify(user.user.id);
      await due();
      await sendDuePushes();
    }
    expect(messages).toHaveLength(3);
    expect(signIns).toBe(1);
  });

  it('two API instances never send the same one twice', async () => {
    const user = await withDevice();
    for (let i = 0; i < 10; i++) await notify(user.user.id, 'booking', `Number ${i}`);
    await due();
    const counts = await Promise.all([sendDuePushes(), sendDuePushes(), sendDuePushes()]);
    expect(counts.reduce((a, b) => a + b)).toBe(10);
    expect(new Set(messages.map((m) => m.notification.title)).size).toBe(10);
    expect(messages).toHaveLength(10);
  });

  it('a notification that is rolled back is never sent', async () => {
    const user = await withDevice();
    const db = await pool.connect();
    await db.query('BEGIN');
    await db.query('SELECT * FROM create_notification($1, $2, $3, $4)', [user.user.id, 'booking', 'Never happened', 'x']);
    await db.query('ROLLBACK');
    db.release();
    expect(await queued()).toBe(0);
  });

  it('respects categories switched off, and notifications already read', async () => {
    const user = await withDevice();
    const prefs = defaultPreferences();
    prefs.categories.match.inApp = false;
    expect((await request(app).put('/api/users/me/notification-preferences').set(auth(user)).send(prefs)).status).toBe(200);
    await notify(user.user.id, 'match', 'Muted');
    await notify(user.user.id, 'booking', 'Read on the website');
    await request(app).patch('/api/notifications/read-all').set(auth(user)).send({});
    await due();
    expect(await sendDuePushes()).toBe(0);
    expect(messages).toHaveLength(0);
    expect(await queued()).toBe(0);
  });
});

describe('stopping', () => {
  it('sends nothing after signing out, even what was already queued', async () => {
    const user = await withDevice();
    await notify(user.user.id);
    await pool.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1', [user.user.id]);
    await notify(user.user.id);
    await due();
    expect(await sendDuePushes()).toBe(0);
    expect(await queued()).toBe(0);
  });

  it('sends nothing once push is switched off in the app', async () => {
    const user = await withDevice();
    expect((await request(app).delete('/api/notifications/devices/current').set(auth(user))).status).toBe(200);
    await notify(user.user.id);
    expect(await queued()).toBe(0);
  });

  it('forgets a phone that uninstalled the app', async () => {
    const user = await withDevice();
    answer = { status: 404, body: { error: { message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } } };
    await notify(user.user.id);
    await due();
    await sendDuePushes();
    expect((await pool.query('SELECT 1 FROM push_devices WHERE token = $1', [user.device])).rowCount).toBe(0);
  });
});

describe('when something is down', () => {
  it('tries again later and gives up after five attempts', async () => {
    const user = await withDevice();
    answer = { status: 503 };
    await notify(user.user.id);
    for (let i = 1; i <= 5; i++) {
      expect(await queued()).toBe(1);
      await due();
      await sendDuePushes();
      expect(messages).toHaveLength(i);
    }
    expect(await queued()).toBe(0);
  });

  it('delivers on the retry once Firebase is back', async () => {
    const user = await withDevice();
    answer = { status: 500 };
    await notify(user.user.id);
    await due();
    expect(await sendDuePushes()).toBe(0);
    answer = { status: 200 };
    await due();
    expect(await sendDuePushes()).toBe(1);
  });

  it('drops alerts more than an hour old', async () => {
    const user = await withDevice();
    await notify(user.user.id);
    await pool.query(`UPDATE push_outbox SET created_at = now() - interval '61 minutes', next_attempt_at = now()`);
    expect(await sendDuePushes()).toBe(0);
    expect(await queued()).toBe(0);
  });

  it('does nothing without a service account, and explains a broken one without printing it', async () => {
    const user = await withDevice();
    editable.FIREBASE_SERVICE_ACCOUNT = '';
    await notify(user.user.id);
    await due();
    expect(await sendDuePushes()).toBe(0);
    expect(() => readServiceAccount('{"private_key":"SECRET"}')).toThrow(/not a valid service account/);
    expect(() => readServiceAccount('{"private_key":"SECRET"}')).not.toThrow(/SECRET/);
    expect(readServiceAccount(Buffer.from(key).toString('base64')).project_id).toBe('matchify-test');
  });
});
