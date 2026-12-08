// Real SMTP delivery, against a local SMTP server (what a provider such as Brevo or SES receives).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SMTPServer } from 'smtp-server';
import type { AddressInfo } from 'node:net';
import { renderEmail, smtpMailer } from '../src/mail.js';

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

  it('escapes HTML in the message and links URLs', () => {
    const { html } = renderEmail('Hi <b>Ali</b>\n\nOpen https://x.test/a?b=1&c=2');
    expect(html).toContain('Hi &lt;b&gt;Ali&lt;/b&gt;');
    expect(html).toContain('<a href="https://x.test/a?b=1&amp;c=2"');
  });
});
