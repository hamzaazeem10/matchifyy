// Gmail through the Gmail API (MAIL_MODE=gmail): nodemailer builds the message, which is posted over HTTPS.
import { describe, expect, it } from 'vitest';
import { GMAIL_SEND_URL, describeGmailAuthError, gmailApiMailer } from '../src/mail.js';

const options = { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret', refreshToken: 'refresh', from: 'Matchify <sender@gmail.com>' };

function fakeFetch(status = 200, body = '{"id":"1"}') {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('Gmail API mailer', () => {
  it('posts a complete MIME message (text + HTML) with the OAuth access token', async () => {
    const f = fakeFetch();
    const mailer = gmailApiMailer(options, { accessToken: async () => 'tok123', fetch: f.fn });
    await mailer.sendPasswordReset('zara@example.com', 'Zara Iqbal', 'https://app.matchify.test/reset-password?token=abc');
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe(GMAIL_SEND_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok123');
    const raw = Buffer.from(JSON.parse(init.body as string).raw, 'base64url').toString();
    expect(raw).toMatch(/^From: Matchify <sender@gmail\.com>$/m);
    expect(raw).toMatch(/^To: zara@example\.com$/m);
    expect(raw).toMatch(/^Subject: Reset your Matchify password$/m);
    expect(raw).toContain('text/plain');
    expect(raw).toContain('text/html');
    // Bodies are quoted-printable: undo soft line breaks and =3D before looking for the link.
    expect(raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=')).toContain('https://app.matchify.test/reset-password?token=abc');
  });

  it('reports a refused message with the HTTP status', async () => {
    const f = fakeFetch(403, '{"error":{"message":"Gmail API has not been used"}}');
    const mailer = gmailApiMailer(options, { accessToken: async () => 'tok', fetch: f.fn });
    await expect(mailer.send!('a@example.com', 'Hi', 'Hello')).rejects.toThrow(/HTTP 403.*Gmail API is enabled/);
  });

  it('verify checks the sign-in only, without sending', async () => {
    const f = fakeFetch();
    let asked = 0;
    const mailer = gmailApiMailer(options, { accessToken: async () => (asked++, 'tok'), fetch: f.fn });
    await mailer.verify!();
    expect(asked).toBe(1);
    expect(f.calls).toHaveLength(0);
  });

  it('explains an expired refresh token', () => {
    const msg = describeGmailAuthError({ message: 'invalid_grant', response: { data: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } });
    expect(msg).toMatch(/expired or revoked.*Testing/);
  });
});
