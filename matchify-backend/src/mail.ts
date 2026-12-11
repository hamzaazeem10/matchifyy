import nodemailer from 'nodemailer';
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

/**
 * Real email over SMTP: any provider (Brevo, SendGrid, Mailgun, Amazon SES, Resend's SMTP, Gmail with an app
 * password). Configure with SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM.
 */
export function smtpMailer(options: { host: string; port: number; user?: string; pass?: string; from: string; secure?: boolean }): Mailer {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure ?? options.port === 465,
    auth: options.user ? { user: options.user, pass: options.pass ?? '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  const deliver = async (to: string, subject: string, text: string) => {
    await transport.sendMail({ from: options.from, to, subject, ...renderEmail(text) });
  };
  return {
    async sendPasswordReset(to, name, link) {
      await deliver(
        to,
        'Reset your Matchify password',
        `Hi ${name},\n\nSomeone (hopefully you) asked to reset the password for your Matchify account. Choose a new one here:\n\n${link}\n\nThe link works once and expires in ${config.passwordResetTtlMinutes} minutes. If you didn't ask for this, ignore this email: your password stays the same.`,
      );
    },
    send: deliver,
    async verify() {
      await transport.verify();
    },
  };
}

function initial(): Mailer {
  if (config.MAIL_MODE === 'smtp') {
    return smtpMailer({ host: config.SMTP_HOST!, port: config.SMTP_PORT, user: config.SMTP_USER, pass: config.SMTP_PASS, from: config.MAIL_FROM!, secure: config.SMTP_SECURE });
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
