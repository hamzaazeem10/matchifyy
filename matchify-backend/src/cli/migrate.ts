/**
 * Applies db/migrations/*.sql in name order and records each one in schema_migrations.
 *   npm run migrate               apply pending migrations
 *   npm run migrate -- --status   list applied / pending / changed without changing anything
 * Each migration file is safe to re-run, so files you already ran by hand in the Supabase SQL Editor can simply be
 * applied again.
 *
 * Safety (all environments): one run at a time (a database advisory lock, so two deploys can't migrate together).
 * Production (NODE_ENV=production) also refuses to run when:
 *   - a migration was edited after it was applied (its checksum changed), or the database has migrations this code
 *     doesn't know (it's older than the database: e.g. a rollback to a previous version);
 *   - there are pending migrations and MIGRATE_CONFIRM isn't set to the name of the newest pending file. Setting it
 *     is the confirmation that a backup was taken (see DEPLOYMENT.md). A refused pre-deploy step stops the deploy,
 *     and the running version stays up.
 */
import { pool } from '../db.js';
import { runMigrations } from './runMigrations.js';

runMigrations({ statusOnly: process.argv.includes('--status') })
  .catch((error: Error) => {
    console.error('\nMigration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
