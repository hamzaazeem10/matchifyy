/**
 * Sends one test email with the current mail settings, to check delivery before (or after) going live.
 *   npm run mail:test -- --to you@gmail.com        (development, reads .env)
 *   npm run mail:test:prod -- --to you@gmail.com   (built version, e.g. in the Render shell)
 * Exits with an error when the address is missing or the mail server refuses the login or the message.
 * Prints only the host and port, never the SMTP user or password.
 */
import { config } from '../config.js';
import { mailer } from '../mail.js';

const i = process.argv.indexOf('--to');
const to = i >= 0 ? process.argv[i + 1] : undefined;

async function main() {
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new Error('Pass --to with the address to send the test to.');
  if (config.MAIL_MODE !== 'smtp' && config.MAIL_MODE !== 'gmail') console.warn(`MAIL_MODE=${config.MAIL_MODE}: nothing is really sent${config.MAIL_MODE === 'log' ? ' (the message is printed below)' : ''}.`);
  await mailer.verify();
  await mailer.send(to, 'Matchify test email', `This is a test from Matchify (${config.APP_URL}).\n\nIf you can read this, password-reset and verification emails will arrive too.`);
  console.info(`Test email handed to ${config.MAIL_MODE === 'smtp' ? `${config.SMTP_HOST}:${config.SMTP_PORT}` : config.MAIL_MODE === 'gmail' ? 'the Gmail API' : `MAIL_MODE=${config.MAIL_MODE}`} for ${to}.`);
}

main().catch((error: Error) => {
  console.error('Mail test failed:', error.message);
  process.exitCode = 1;
});
