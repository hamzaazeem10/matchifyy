// Real SMTP delivery, against a local SMTP server (what a provider such as Brevo or SES receives).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SMTPServer } from 'smtp-server';
import type { AddressInfo } from 'node:net';
import { addressOf, describeSmtpError, renderEmail, smtpMailer, smtpTransportOptions } from '../src/mail.js';
import { isAuthoritativeGoogleEmail } from '../src/auth/google.js';
import { vi } from 'vitest';
import nodemailer from 'nodemailer';

const received: { from: string; to: string[]; raw: string; user?: string }[] = [];
let server: SMTPServer;
let port: number;

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onAuth(auth, _session, cb) {
      if (auth.username === 'apikey' && auth.password === 'secret') cb(null, { user: auth.username });
      else cb(new Error('Invalid login'));
    },
    onData(stream, session, cb) {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString()));
      stream.on('end', () => {
        received.push({ from: session.envelope.mailFrom ? (session.envelope.mailFrom as { address: string }).address : '', to: session.envelope.rcptTo.map((r) => r.address), raw, user: session.user as string | undefined });
        cb();
      });
    },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('SMTP mailer', () => {
  it('sends the password reset with a working link, as text and HTML, after signing in to the server', async () => {
    const mailer = smtpMailer({ host: '127.0.0.1', port, user: 'apikey', pass: 'secret', from: 'Matchify <no-reply@matchify.test>' });
    await mailer.sendPasswordReset('zara@example.com', 'Zara Iqbal', 'https://app.matchify.test/reset-password?token=abc%2B1');
    const m = received.at(-1)!;
    expect(m.user).toBe('apikey');
    expect(m.from).toBe('no-reply@matchify.test');
    expect(m.to).toEqual(['zara@example.com']);
    expect(m.raw).toMatch(/Subject: Reset your Matchify password/);
    expect(m.raw).toMatch(/text\/plain/);
    expect(m.raw).toMatch(/text\/html/);
    const decoded = m.raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_s, h: string) => String.fromCharCode(parseInt(h, 16)));
    expect(decoded).toContain('https://app.matchify.test/reset-password?token=abc%2B1');
  });

  it('reports a wrong password from the server (callers log it and carry on)', async () => {
    const mailer = smtpMailer({ host: '127.0.0.1', port, user: 'apikey', pass: 'wrong', from: 'no-reply@matchify.test' });
    await expect(mailer.send!('a@b.test', 'Hi', 'Hello')).rejects.toThrow();
  });

  it('refuses to sign in over a connection that is not encrypted, unless the server is on this machine', () => {
    const gmail = smtpTransportOptions({ host: 'smtp.gmail.com', port: 587, user: 'me@gmail.com', pass: 'abcd efgh ijkl mnop', from: 'Matchify <me@gmail.com>' });
    expect(gmail).toMatchObject({ host: 'smtp.gmail.com', port: 587, secure: false, requireTLS: true, tls: { minVersion: 'TLSv1.2' } });
    // Gmail shows app passwords in groups of four; the spaces aren't part of it.
    expect(gmail.auth).toEqual({ user: 'me@gmail.com', pass: 'abcdefghijklmnop' });

    expect(smtpTransportOptions({ host: 'smtp.gmail.com', port: 465, user: 'me@gmail.com', pass: 'x', from: 'x' })).toMatchObject({ secure: true, requireTLS: false });
    expect(smtpTransportOptions({ host: 'smtp-relay.brevo.com', port: 587, user: 'u', pass: 'p a', from: 'x' })).toMatchObject({ requireTLS: true, auth: { pass: 'p a' } });
    expect(smtpTransportOptions({ host: '127.0.0.1', port: 2525, from: 'x' })).toMatchObject({ requireTLS: false, auth: undefined });
  });

  it('a non-encrypted remote server is refused before the password is sent', async () => {
    // Our test server offers no STARTTLS. The settings a remote host gets, pointed at it, must give up, not send AUTH.
    const before = received.length;
    const remote = smtpTransportOptions({ host: 'smtp.example.com', port, user: 'apikey', pass: 'secret', from: 'no-reply@matchify.test' });
    const transport = nodemailer.createTransport({ ...remote, host: '127.0.0.1', tls: { ...remote.tls, servername: undefined } });
    await expect(transport.sendMail({ from: 'no-reply@matchify.test', to: 'a@b.test', subject: 'Hi', text: 'Hello' })).rejects.toThrow(/STARTTLS/i);
    expect(received.length).toBe(before);
  });

  it('explains Gmail sign-in and connection failures without echoing any secret', () => {
    const auth = describeSmtpError(Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'), { code: 'EAUTH', responseCode: 535 }), 'smtp.gmail.com');
    expect(auth).toMatch(/App Password/);
    expect(describeSmtpError(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }), 'smtp.gmail.com')).toMatch(/port 587/);
    expect(describeSmtpError(new Error('Invalid login'), 'smtp-relay.brevo.com')).toBe('Invalid login');
    expect(addressOf('Matchify <Me@Gmail.com>')).toBe('me@gmail.com');
    expect(addressOf('me@gmail.com')).toBe('me@gmail.com');
  });

  it('escapes HTML in the message and links URLs', () => {
    const { html } = renderEmail('Hi <b>Ali</b>\n\nOpen https://x.test/a?b=1&c=2');
    expect(html).toContain('Hi &lt;b&gt;Ali&lt;/b&gt;');
    expect(html).toContain('<a href="https://x.test/a?b=1&amp;c=2"');
  });
});

describe('SMTP settings are checked when the server starts', () => {
  const smtpEnv = { MAIL_MODE: 'smtp', SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '587', SMTP_USER: 'me@gmail.com', SMTP_PASS: 'abcd efgh ijkl mnop', MAIL_FROM: 'Matchify <me@gmail.com>' };
  const load = async (env: Record<string, string>) => {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    try {
      return await import('../src/config.js');
    } finally {
      vi.unstubAllEnvs();
    }
  };

  it('accepts a complete Gmail setup (app password with or without spaces)', async () => {
    await expect(load(smtpEnv)).resolves.toBeTruthy();
    await expect(load({ ...smtpEnv, SMTP_PASS: 'abcdefghijklmnop' })).resolves.toBeTruthy();
  });

  it('refuses a half-finished setup with a clear reason', async () => {
    await expect(load({ ...smtpEnv, SMTP_PASS: '' })).rejects.toThrow(/SMTP_PASS: required when SMTP_USER is set/);
    await expect(load({ ...smtpEnv, SMTP_USER: '', SMTP_PASS: '' })).rejects.toThrow(/SMTP_USER: Gmail needs your full Gmail address/);
    await expect(load({ ...smtpEnv, SMTP_USER: 'me' })).rejects.toThrow(/full address/);
    await expect(load({ ...smtpEnv, SMTP_PASS: 'my-normal-password' })).rejects.toThrow(/16-character App Password/);
    await expect(load({ ...smtpEnv, MAIL_FROM: '' })).rejects.toThrow(/MAIL_FROM: required/);
  });

  it('log mode needs none of it', async () => {
    await expect(load({ MAIL_MODE: 'log', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', MAIL_FROM: '' })).resolves.toBeTruthy();
  });
});

describe('Which Google emails may be linked to an existing account', () => {
  it('Gmail and a Workspace domain Google confirms; nothing else', () => {
    expect(isAuthoritativeGoogleEmail('ali@gmail.com', undefined)).toBe(true);
    expect(isAuthoritativeGoogleEmail('ali@googlemail.com', undefined)).toBe(true);
    expect(isAuthoritativeGoogleEmail('ali@au.edu.pk', 'au.edu.pk')).toBe(true);
    expect(isAuthoritativeGoogleEmail('ali@yahoo.com', undefined)).toBe(false);
    expect(isAuthoritativeGoogleEmail('ali@au.edu.pk', undefined)).toBe(false);
    expect(isAuthoritativeGoogleEmail('ali@au.edu.pk', 'other.edu.pk')).toBe(false);
  });
});
