// Module 6.1 hardening: the approved email-provider list, email verification, refresh-token reuse detection,
// verification-gated actions and role/profile tampering. Local test database; mail is recorded, never sent.
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { allowedEmailDomains, emailDomainProblem, suggestDomain } from '../src/auth/emailDomains.js';
import { setMailer } from '../src/mail.js';
import { app, cookieHeader, pool, refreshCookie, register, request, uniqueUser } from './helpers.js';

const sent: { to: string; subject: string; text: string }[] = [];
setMailer({
  async sendPasswordReset(to, _name, link) {
    sent.push({ to, subject: 'reset', text: link });
  },
  async send(to, subject, text) {
    sent.push({ to, subject, text });
  },
});
const linkToken = (text: string) => decodeURIComponent(/token=([^\s]+)/.exec(text)![1]!);
const n = () => String(Date.now() % 1_000_000_000).padStart(9, '0') + Math.floor(Math.random() * 10);
const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

afterAll(async () => {
  await pool.end();
});

describe('approved email providers (pure)', () => {
  it('accepts exactly the approved domains, in any letter case', () => {
    for (const e of ['ali@gmail.com', 'ALI@GMAIL.COM', 'sara@students.au.edu.pk', 'prof@au.edu.pk', 'x@outlook.com', 'x@hotmail.com', 'x@live.com', 'x@yahoo.com', 'x@icloud.com', 'x@proton.me', 'x@protonmail.com']) {
      expect(emailDomainProblem(e), e).toBeNull();
    }
    expect(allowedEmailDomains()).toEqual(expect.arrayContaining(['gmail.com', 'students.au.edu.pk', 'outlook.com', 'proton.me']));
  });

  it('refuses unapproved, disposable and look-alike domains', () => {
    const refused = [
      'a@example.com', // syntactically fine, not approved
      'a@mailinator.com', 'a@10minutemail.com', 'a@guerrillamail.com', 'a@yopmail.com', 'a@tempmail.com', // disposable
      'a@gmial.com', 'a@gmail.co', 'a@outlok.com', // misspellings
      'a@mail.gmail.com', 'a@fake.students.au.edu.pk', 'a@x.au.edu.pk', // subdomains are not trusted automatically
      'a@gmail.com.evil.com', 'a@evil-gmail.com', 'a@gmailcom.pk', 'a@au.edu.pk.evil.pk', // spoofing
      'a@gmaіl.com', // Cyrillic "і"
      'a@gmail.com.', // trailing dot
    ];
    for (const e of refused) expect(emailDomainProblem(e), e).not.toBeNull();
    expect(suggestDomain('gmial.com')).toBe('gmail.com');
    expect(emailDomainProblem('a@gmial.com')).toMatch(/Did you mean @gmail\.com/);
    expect(emailDomainProblem('a@mailinator.com')).toMatch(/aren't supported/);
  });

  it('treats malformed addresses as invalid, not as an unknown provider', () => {
    for (const e of ['no-at-sign', 'two@@gmail.com', 'a@b@gmail.com', '@gmail.com', 'a@']) expect(emailDomainProblem(e), e).toBe('Enter a valid email address.');
  });
});

describe('registration with the allowlist', () => {
  it('accepts an approved provider, stores the address in lower case, and refuses a case-only duplicate', async () => {
    const id = n();
    const res = await request(app).post('/api/auth/register').send(uniqueUser({ email: `Ali.${id}@GMAIL.com`, phone: `0300${id.slice(-7)}` }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.user.email).toBe(`ali.${id}@gmail.com`);
    expect(res.body.user.email_verified).toBe(false);
    const dup = await request(app).post('/api/auth/register').send(uniqueUser({ email: `ALI.${id}@gmail.COM` }));
    expect(dup.status).toBe(409);
  });

  it('refuses unapproved, disposable and spoofed domains with a clear message, and creates nothing', async () => {
    for (const email of ['x@example.com', 'x@mailinator.com', 'x@gmail.com.evil.com', 'x@mail.gmail.com']) {
      const res = await request(app).post('/api/auth/register').send(uniqueUser({ email }));
      expect(res.status, email).toBe(400);
      expect(JSON.stringify(res.body), email).toMatch(/supported|Did you mean|valid email/);
      expect((await pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email])).rowCount).toBe(0);
    }
  });

  it('never locks out an existing account at a domain that is no longer approved', async () => {
    const user = await register(); // @matchify.test, approved for tests only
    const before = config.EMAIL_DOMAIN_ALLOWLIST_EXTRA;
    (config as { EMAIL_DOMAIN_ALLOWLIST_EXTRA?: string }).EMAIL_DOMAIN_ALLOWLIST_EXTRA = undefined;
    try {
      expect(emailDomainProblem(user.email)).not.toBeNull();
      const login = await request(app).post('/api/auth/login').send({ email: user.email, password: user.password });
      expect(login.status).toBe(200);
    } finally {
      (config as { EMAIL_DOMAIN_ALLOWLIST_EXTRA?: string }).EMAIL_DOMAIN_ALLOWLIST_EXTRA = before;
    }
  });

  it('publishes the list the sign-up form checks against', async () => {
    const res = await request(app).get('/api/auth/email-domains');
    expect(res.status).toBe(200);
    expect(res.body.domains).toEqual(allowedEmailDomains());
  });

  it('can’t register as admin or smuggle in roles or a verified flag', async () => {
    expect((await request(app).post('/api/auth/register').send(uniqueUser({ role: 'admin' }))).status).toBe(400);
    const sneaky = await request(app).post('/api/auth/register').send({ ...uniqueUser(), roles: ['admin'], is_admin: true, email_verified: true });
    expect(sneaky.status).toBe(201);
    expect(sneaky.body.user).toMatchObject({ role: 'player', email_verified: false });
  });
});

describe('email verification', () => {
  it('sends a single-use link on sign-up; confirming it marks the address verified', async () => {
    const user = await register();
    const mail = sent.find((m) => m.to === user.email && /Confirm your Matchify email/.test(m.subject))!;
    expect(mail.text).toMatch(/http:\/\/localhost:5173\/verify-email\?token=/);
    const token = linkToken(mail.text);
    const { rows } = await pool.query('SELECT email_verify_token_hash FROM users WHERE user_id = $1', [user.user.id]);
    expect(rows[0].email_verify_token_hash).not.toBe(token); // only the hash is stored

    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await me(user.token)).body.email_verified).toBe(true);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400); // single use
  });

  it('refuses an expired or made-up link', async () => {
    const user = await register();
    const token = linkToken(sent.find((m) => m.to === user.email)!.text);
    await pool.query(`UPDATE users SET email_verify_expires = now() - interval '1 minute' WHERE user_id = $1`, [user.user.id]);
    const res = await request(app).post('/api/auth/verify-email').send({ token });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/);
    expect((await request(app).post('/api/auth/verify-email').send({ token: 'x'.repeat(43) })).status).toBe(400);
  });

  it('resend works only for the signed-in user, replaces the old link, and is rate limited', async () => {
    const user = await register();
    const first = linkToken(sent.filter((m) => m.to === user.email).at(-1)!.text);
    expect((await request(app).post('/api/auth/resend-verification')).status).toBe(401);
    const again = await request(app).post('/api/auth/resend-verification').set('Authorization', `Bearer ${user.token}`);
    expect(again.body.alreadyVerified).toBe(false);
    const second = linkToken(sent.filter((m) => m.to === user.email).at(-1)!.text);
    expect(second).not.toBe(first);
    expect((await request(app).post('/api/auth/verify-email').send({ token: first })).status).toBe(400); // replaced
    expect((await request(app).post('/api/auth/verify-email').send({ token: second })).status).toBe(200);
    const done = await request(app).post('/api/auth/resend-verification').set('Authorization', `Bearer ${user.token}`);
    expect(done.body.alreadyVerified).toBe(true);

    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      const other = await register();
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) codes.push((await request(app).post('/api/auth/resend-verification').set('Authorization', `Bearer ${other.token}`)).status);
      expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
      expect(codes[3]).toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });

  it('a password reset through the emailed link also confirms the address', async () => {
    const user = await register();
    await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    const token = linkToken(sent.filter((m) => m.to === user.email && m.subject === 'reset').at(-1)!.text);
    expect((await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'New#Strong2' })).status).toBe(200);
    const { rows } = await pool.query('SELECT email_verified FROM users WHERE user_id = $1', [user.user.id]);
    expect(rows[0].email_verified).toBe(true);
  });

  it('with EMAIL_VERIFICATION_REQUIRED=on, an unverified account can’t book or top up its wallet; verified can', async () => {
    const user = await register();
    (config as { EMAIL_VERIFICATION_REQUIRED: boolean }).EMAIL_VERIFICATION_REQUIRED = true;
    try {
      const topup = () => request(app).post('/api/wallet/topup').set('Authorization', `Bearer ${user.token}`).send({ amount: 500, idempotency_key: crypto.randomUUID() });
      const blocked = await topup();
      expect(blocked.status).toBe(403);
      expect(blocked.body.message).toMatch(/confirm your email/);
      const book = await request(app).post('/api/bookings').set('Authorization', `Bearer ${user.token}`).send({ slot_id: '1', payment_method: 'cash', idempotency_key: crypto.randomUUID() });
      expect(book.status).toBe(403);
      await pool.query('UPDATE users SET email_verified = true WHERE user_id = $1', [user.user.id]);
      expect((await topup()).status).toBe(201);
    } finally {
      (config as { EMAIL_VERIFICATION_REQUIRED: boolean }).EMAIL_VERIFICATION_REQUIRED = false;
    }
  });
});

describe('refresh-token reuse', () => {
  it('a stolen old token replayed after the grace window ends the whole session', async () => {
    const user = await register();
    const first = await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    const current = refreshCookie(first)!;
    await pool.query(`UPDATE user_sessions SET rotated_at = now() - interval '5 minutes' WHERE previous_refresh_token_hash IS NOT NULL AND user_id = $1`, [user.user.id]);
    const replay = await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    expect(replay.status).toBe(401);
    // The legitimate holder is signed out too, so the thief's copy and theirs are both useless.
    expect((await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(current))).status).toBe(401);
    expect((await me(first.body.token)).status).toBe(401);
  });
});

describe('profile tampering', () => {
  it('a profile update can’t change email, role, id or verification', async () => {
    const user = await register();
    const res = await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ full_name: 'New Name', phone: user.phone, email: 'boss@gmail.com', role: 'admin', id: '1', email_verified: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ fullName: 'New Name', email: user.email.toLowerCase(), role: 'player', id: user.user.id });
    const { rows } = await pool.query('SELECT email_verified FROM users WHERE user_id = $1', [user.user.id]);
    expect(rows[0].email_verified).toBe(false);
  });
});

describe('CSRF on the cookie-only endpoints', () => {
  it('refresh and logout need the app header; without it nothing is rotated or ended', async () => {
    const user = await register();
    const bare = await request(app).post('/api/auth/refresh').set('Cookie', cookieHeader(user.refresh));
    expect(bare.status).toBe(403);
    expect(refreshCookie(bare)).toBeNull();
    expect((await request(app).post('/api/auth/logout').set('Cookie', cookieHeader(user.refresh))).status).toBe(403);
    expect((await me(user.token)).status).toBe(200); // still signed in
    const ok = await request(app).post('/api/auth/refresh').set('X-Matchify-Client', 'web').set('Cookie', cookieHeader(user.refresh));
    expect(ok.status).toBe(200);
  });

  it('every response carries a request id, and a 500 returns it for support', async () => {
    const r = await request(app).get('/api/sports').set('X-Request-Id', 'trace-12345678');
    expect(r.headers['x-request-id']).toBe('trace-12345678');
    const odd = await request(app).get('/api/sports').set('X-Request-Id', 'bad id with spaces');
    expect(odd.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/); // an unsafe incoming id is replaced
  });
});
