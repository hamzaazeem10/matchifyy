import { createApp } from './app.js';
import { startAiJobs, stopAiJobs } from './ai/jobs.js';
import { loadPolicies } from './admin/policies.js';
import { settleDueBookings } from './bookings/view.js';
import { stopListening } from './notifications/live.js';
import { sendNotificationEmails } from './notifications/email.js';
import { startPushSender, stopPushSender } from './notifications/push.js';
import { config } from './config.js';
import { pool } from './db.js';
import { addressOf, describeSmtpError, isGmailHost, mailer } from './mail.js';
import { log } from './logger.js';
import { runMigrations } from './cli/runMigrations.js';
import { migrationAdvice, missingMigrations } from './schemaCheck.js';
import { ensureMainAdmin } from './admin/admins.js';
import { seedDemoOnStart } from './demo/onStart.js';

async function main() {
  const { rows } = await pool.query<{ timezone: string }>('SHOW timezone');
  if (rows[0]?.timezone && !/^(UTC|Etc\/UTC|GMT)$/i.test(rows[0].timezone)) {
    log.warn(`[db] Database timezone is ${rows[0].timezone}; Matchify expects UTC (Supabase's default).`);
  }

  // Render runs the pre-deploy migration step only on paid instances. With MIGRATE_CONFIRM set (after a backup), the
  // server applies pending migrations itself before it starts taking requests; without it, nothing is changed.
  if (process.env.MIGRATE_CONFIRM?.trim()) {
    try {
      const { ran } = await runMigrations({ print: { info: (m: string) => log.info(`[migrate]${m}`), warn: (m: string) => log.warn(`[migrate]${m}`) } });
      if (ran.length) log.info(`[migrate] Applied ${ran.join(', ')}. You can now remove MIGRATE_CONFIRM.`);
    } catch (error) {
      log.error(`[migrate] Not applied: ${(error as Error).message}`);
    }
  }
  const missing = await missingMigrations();
  if (missing.length) log.error(`[db] ${migrationAdvice(missing)} Until then /api/health answers 503 and parts of the site fail.`);
  // ADMIN_EMAIL + ADMIN_PASSWORD: the main admin account exists and signs in with that password.
  await ensureMainAdmin();

  if (config.isProduction && config.MAIL_MODE === 'log') {
    log.warn('[mail] MAIL_MODE=log in production: password-reset and invitation links go to the server log, not to users. Set MAIL_MODE=gmail or smtp.');
  }
  if (config.MAIL_MODE === 'smtp') {
    // Gmail sends from the signed-in account: any other From is replaced unless it is a "Send mail as" alias there.
    if (isGmailHost(config.SMTP_HOST) && addressOf(config.MAIL_FROM) !== addressOf(config.SMTP_USER)) {
      log.warn('[mail] MAIL_FROM is not the Gmail address in SMTP_USER: Gmail will show emails as from SMTP_USER unless MAIL_FROM is a verified "Send mail as" alias.');
    }
    // At start-up, not on first use: a wrong password or host shows in the deploy log straight away.
    mailer
      .verify()
      .then(() => log.info(`[mail] SMTP ready (${config.SMTP_HOST}:${config.SMTP_PORT}).`))
      .catch((error: unknown) =>
        log.error(`[mail] SMTP check FAILED (${config.SMTP_HOST}:${config.SMTP_PORT}): ${describeSmtpError(error, config.SMTP_HOST)} Password-reset and verification emails will not arrive.`),
      );
  }
  if (config.MAIL_MODE === 'gmail') {
    mailer
      .verify()
      .then(() => log.info(`[mail] Gmail API ready (sending as ${addressOf(config.MAIL_FROM)}).`))
      .catch((error: unknown) => log.error(`[mail] Gmail API check FAILED: ${(error as Error).message} Password-reset and verification emails will not arrive.`));
  }
  if (!config.AI_SERVICE_URL) log.info('[ai] AI_SERVICE_URL is not set: AI features use their rule-based answers.');

  const server = createApp().listen(config.PORT, () => {
    log.info(`Matchify API listening on http://localhost:${config.PORT}/api`);
    // DEMO_SEED + DEMO_PASSWORD: demo data, once, in the background (demo/onStart.ts).
    void seedDemoOnStart();
  });

  // Completes finished sessions (paying owners for wallet bookings) and expires requests nobody confirmed in time.
  const settle = () => settleDueBookings().catch((error) => log.error('[settle]', { error }));
  void settle();
  const settler = setInterval(settle, 60_000);
  settler.unref();

  // Email copies of new notifications, for users who switched email on for that kind (NOTIFICATION_EMAILS=on).
  const emailOut = () => sendNotificationEmails().catch((error) => log.error('[mail] notification sweep', { error }));
  const emailer = setInterval(emailOut, 60_000);
  emailer.unref();

  // Policies an admin set (no-show penalties, AI alert thresholds); the defaults apply until they load.
  void loadPolicies();

  // Smart notifications, no-show scoring and the weekly retrain (AI_JOBS=on).
  startAiJobs();

  // Push notifications to the Android app (FIREBASE_SERVICE_ACCOUNT).
  startPushSender();

  const shutdown = () => {
    clearInterval(settler);
    clearInterval(emailer);
    stopAiJobs();
    stopPushSender();
    void stopListening();
    server.close(() => void pool.end().then(() => process.exit(0)));
    // Let requests in flight finish; live notification streams stay open, so cut what's left after 8 seconds.
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 8_000).unref();
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  log.error('Failed to start:', { error });
  process.exit(1);
});
