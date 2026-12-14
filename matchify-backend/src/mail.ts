import nodemailer from 'nodemailer';
import { OAuth2Client } from 'google-auth-library';
import { config } from './config.js';

export interface Mailer {
  sendPasswordReset(to: string, name: string, link: string): Promise<void>;
  /** Any other account email (staff invitations, suspension notices). Optional so simple test doubles still fit. */
  send?(to: string, subject: string, text: string): Promise<void>;
  /** Checks the connection and login to the mail server without sending anything (SMTP only). */
  verify?(): Promise<void>;
}

/** Development mailer: prints the message to the server console. */
const logMailer: Mailer = {
  async sendPasswordReset(to, name, link) {
    console.info(`[mail] Password reset for ${name} <${to}>: ${link}`);
  },
  async send(to, subject, text) {
    console.info(`[mail] To <${to}> — ${subject}\n${text}`);
  },
};

const disabledMailer: Mailer = {
  async sendPasswordReset() {
    /* intentionally does nothing */
  },
  async send() {
    /* intentionally does nothing */
  },
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Plain text, plus a simple HTML version with clickable links (no images, no tracking). */
export function renderEmail(text: string): { text: string; html: string } {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1e8c59">$1</a>')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1b2432">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;font-size:15px;line-height:1.5">
<p style="margin:0 0 20px;font-weight:bold;font-size:18px;color:#1e8c59">Matchify</p>${body}
<p style="margin:24px 0 0;font-size:12px;color:#6b7785">You received this because of your Matchify account.</p></div></body></html>`;
  return { text, html };
}

export interface SmtpOptions {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  secure?: boolean;
}

export const isGmailHost = (host: string | undefined) => /^smtp\.(gmail|googlemail)\.com$/i.test((host ?? '').trim());

/** A mail server on this machine (a test or development catcher), which may not offer TLS. */
const isLoopback = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i.test(host.trim());

/**
 * The nodemailer transport settings. Port 465 uses TLS from the start; any other port must upgrade with STARTTLS
 * before signing in (requireTLS), so a password is never sent in the clear, except to a server on this machine.
 * Gmail shows app passwords in groups of four ("abcd efgh ijkl mnop"); the spaces are not part of it.
 */
export function smtpTransportOptions(options: SmtpOptions) {
  const secure = options.secure ?? options.port === 465;
  const pass = isGmailHost(options.host) ? (options.pass ?? '').replace(/\s+/g, '') : (options.pass ?? '');
  return {
    host: options.host.trim(),
    port: options.port,
    secure,
    requireTLS: !secure && !isLoopback(options.host),
    tls: { minVersion: 'TLSv1.2' as const, servername: options.host.trim() },
    auth: options.user ? { user: options.user.trim(), pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

/**
 * A one-line reason for a failed SMTP check or send, safe to log: nodemailer's messages never contain the password,
 * and for Gmail the usual fixes are named.
 */
export function describeSmtpError(error: unknown, host: string | undefined): string {
  const e = error as { code?: string; responseCode?: number; message?: string };
  const base = (e?.message ?? String(error)).split('\n')[0]!.slice(0, 300);
  if (!isGmailHost(host)) return base;
  if (e?.code === 'EAUTH' || e?.responseCode === 535 || e?.responseCode === 534) {
    return `${base} — Gmail refused the sign-in: SMTP_USER must be the full Gmail address and SMTP_PASS a 16-character App Password (Google Account -> Security -> 2-Step Verification on -> App passwords), not your normal Gmail password.`;
  }
  if (e?.code === 'ETIMEDOUT' || e?.code === 'ECONNECTION' || e?.code === 'ESOCKET') {
    return `${base} — couldn't reach smtp.gmail.com: check the internet connection and that port 587 (or 465 with SMTP_SECURE=true) isn't blocked.`;
  }
  return base;
}

/** The bare address in "Name <address>" or "address". */
export const addressOf = (from: string | undefined) => (from ?? '').match(/<([^>]+)>/)?.[1]?.trim().toLowerCase() ?? (from ?? '').trim().toLowerCase();

/**
 * Real email over SMTP: any provider (Brevo, SendGrid, Mailgun, Amazon SES, Resend's SMTP, Gmail with an app
 * password). Configure with SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM.
 */
export function smtpMailer(options: SmtpOptions): Mailer {
  const transport = nodemailer.createTransport(smtpTransportOptions(options));
  const deliver = async (to: string, subject: string, text: string) => {
    await transport.sendMail({ from: options.from, to, subject, ...renderEmail(text) });
  };
  return {
    sendPasswordReset: (to, name, link) => deliver(to, ...passwordResetEmail(name, link)),
    send: deliver,
    async verify() {
      await transport.verify();
    },
  };
}

const passwordResetEmail = (name: string, link: string): [string, string] => [
  'Reset your Matchify password',
  `Hi ${name},\n\nSomeone (hopefully you) asked to reset the password for your Matchify account. Choose a new one here:\n\n${link}\n\nThe link works once and expires in ${config.passwordResetTtlMinutes} minutes. If you didn't ask for this, ignore this email: your password stays the same.`,
];

export interface GmailApiOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** "Name <address>": Gmail sends from the signed-in account, so the address should be that Gmail address. */
  from: string;
}

export const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/**
 * Real email from a Gmail account without SMTP: nodemailer builds the message (text + HTML, encoded headers) and it is
 * sent through the Gmail API over HTTPS, signed in with Google OAuth (a refresh token with the gmail.send scope).
 * Hosts that block SMTP ports, such as Render's free plan, still allow this. Configure with MAIL_MODE=gmail,
 * GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN and MAIL_FROM.
 */
export function gmailApiMailer(
  options: GmailApiOptions,
  deps: { accessToken?: () => Promise<string>; fetch?: typeof fetch } = {},
): Mailer {
  // Builds the raw MIME message only: nothing leaves the server through this transport.
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  const oauth = new OAuth2Client(options.clientId.trim(), options.clientSecret.trim());
  oauth.setCredentials({ refresh_token: options.refreshToken.trim() });
  const accessToken =
    deps.accessToken ??
    (async () => {
      try {
        const { token } = await oauth.getAccessToken();
        if (!token) throw new Error('Google returned no access token');
        return token;
      } catch (error) {
        throw new Error(describeGmailAuthError(error));
      }
    });
  const doFetch = deps.fetch ?? fetch;

  const deliver = async (to: string, subject: string, text: string) => {
    const info = await composer.sendMail({ from: options.from, to, subject, ...renderEmail(text) });
    const raw = Buffer.from(info.message as Buffer).toString('base64url');
    const res = await doFetch(GMAIL_SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      const hint = res.status === 403 ? ' Check that the Gmail API is enabled in the Google Cloud project and the token has the gmail.send scope.' : '';
      throw new Error(`Gmail API refused the message (HTTP ${res.status}): ${detail}${hint}`);
    }
  };
  return {
    sendPasswordReset: (to, name, link) => deliver(to, ...passwordResetEmail(name, link)),
    send: deliver,
    // gmail.send can't read the mailbox, so the check is that Google accepts the client and refresh token.
    async verify() {
      await accessToken();
    },
  };
}

/** A one-line, loggable reason for a failed Gmail sign-in (never contains the secret or the token). */
export function describeGmailAuthError(error: unknown): string {
  const e = error as { message?: string; response?: { data?: { error?: string; error_description?: string } } };
  const code = e?.response?.data?.error ?? '';
  const base = `Gmail sign-in failed: ${e?.response?.data?.error_description ?? e?.message ?? String(error)}`.split('\n')[0]!.slice(0, 300);
  if (code === 'invalid_grant') {
    return `${base} — the refresh token is expired or revoked. Create a new one (and publish the OAuth consent screen: tokens of apps in "Testing" expire after 7 days).`;
  }
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return `${base} — GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET don't match the OAuth client that issued the refresh token.`;
  }
  return base;
}

function initial(): Mailer {
  if (config.MAIL_MODE === 'smtp') {
    return smtpMailer({ host: config.SMTP_HOST!, port: config.SMTP_PORT, user: config.SMTP_USER, pass: config.SMTP_PASS, from: config.MAIL_FROM!, secure: config.SMTP_SECURE });
  }
  if (config.MAIL_MODE === 'gmail') {
    return gmailApiMailer({
      clientId: config.GMAIL_CLIENT_ID || config.GOOGLE_CLIENT_ID,
      clientSecret: config.GMAIL_CLIENT_SECRET!,
      refreshToken: config.GMAIL_REFRESH_TOKEN!,
      from: config.MAIL_FROM!,
    });
  }
  return config.MAIL_MODE === 'log' ? logMailer : disabledMailer;
}

let current: Mailer = initial();

export const mailer = {
  sendPasswordReset: (to: string, name: string, link: string) => current.sendPasswordReset(to, name, link),
  send: (to: string, subject: string, text: string) => current.send?.(to, subject, text) ?? Promise.resolve(),
  verify: () => current.verify?.() ?? Promise.resolve(),
};

/** Tests swap in a recorder. */
export function setMailer(next: Mailer): void {
  current = next;
}
