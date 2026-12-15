import { pool, type Queryable } from './db.js';

/**
 * Database objects this version of the code relies on, one or more per recent migration. The server checks them at
 * start-up and in /api/health, so a version deployed against a database that is missing a migration reports
 * "migration needed" (and Render keeps the previous version live) instead of failing request by request.
 * It checks the schema itself, not schema_migrations, because migrations may also have been run by hand.
 */
const REQUIRED: { migration: string; sql: string }[] = [
  { migration: '015_match_teams.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'matches' AND column_name = 'teams_saved_at'` },
  { migration: '016_auth_hardening.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'rotated_at'` },
  { migration: '017_rate_limits.sql', sql: `SELECT 1 WHERE to_regclass('public.rate_limit_hits') IS NOT NULL` },
  { migration: '018_google_signin_card_payments_email.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'google_sub'` },
  { migration: '018_push_devices.sql', sql: `SELECT 1 WHERE to_regclass('public.push_devices') IS NOT NULL` },
  { migration: '019_partial_refunds.sql', sql: `SELECT 1 WHERE to_regprocedure('public.payment_kept(text, numeric, numeric)') IS NOT NULL` },
  { migration: '020_manual_payments.sql', sql: `SELECT 1 WHERE to_regclass('public.owner_payment_accounts') IS NOT NULL AND to_regprocedure('public.expire_payment_holds()') IS NOT NULL` },
  { migration: '020_manual_payments.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'hold_expires_at'` },
  { migration: '021_booking_check_in.sql', sql: `SELECT 1 WHERE to_regclass('public.booking_check_ins') IS NOT NULL AND to_regprocedure('public.issue_check_in_token(bigint)') IS NOT NULL` },
  { migration: '022_facility_details.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'grounds' AND column_name = 'parking_spaces'` },
  { migration: '023_proposal_scope_fixes.sql', sql: `SELECT 1 WHERE to_regclass('public.platform_settings') IS NOT NULL AND to_regprocedure('public.reliability_factors(bigint)') IS NOT NULL` },
  { migration: '024_profiles_events_adverts.sql', sql: `SELECT 1 WHERE to_regclass('public.adverts') IS NOT NULL AND to_regclass('public.media_images') IS NOT NULL` },
  { migration: '025_payment_history_email_retry.sql', sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'email_attempts'` },
  { migration: '026_booking_scorers.sql', sql: `SELECT 1 WHERE to_regclass('public.booking_scorecards') IS NOT NULL` },
];

/** The migrations whose objects are missing, in order and without repeats; empty when the database is ready. */
export async function missingMigrations(db: Queryable = pool): Promise<string[]> {
  const missing: string[] = [];
  for (const r of REQUIRED) {
    if (missing.includes(r.migration)) continue;
    const { rows } = await db.query(r.sql);
    if (!rows.length) missing.push(r.migration);
  }
  return missing;
}

/** What to tell the operator when migrations are missing. */
export const migrationAdvice = (missing: string[]) =>
  `The database is missing migration${missing.length > 1 ? 's' : ''} ${missing.join(', ')}. Take a database backup, set MIGRATE_CONFIRM=${missing.at(-1)} on the server and deploy again (see DEPLOYMENT.md, "Database migrations").`;
