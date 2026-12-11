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
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool } from '../db.js';
import { plan, productionRefusal } from './migratePlan.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'db', 'migrations');
const statusOnly = process.argv.includes('--status');
const LOCK_KEY = 4_206_316; // any constant; shared by every migration run

async function main() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   text PRIMARY KEY,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;`);
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);

    const recorded = new Map(
      (await client.query<{ filename: string; checksum: string }>('SELECT filename, checksum FROM schema_migrations')).rows.map((r) => [r.filename, r.checksum]),
    );
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((name) => {
        const sql = readFileSync(join(dir, name), 'utf8');
        return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
      });
    const p = plan(files, recorded);

    for (const n of p.applied) console.info(`  applied  ${n}`);
    for (const n of p.changed) console.warn(`  changed  ${n} (edited after it was applied; not re-run automatically)`);
    for (const n of p.unknown) console.warn(`  unknown  ${n} (recorded in the database, not in this version)`);
    for (const n of p.pending) if (statusOnly) console.info(`  pending  ${n}`);
    if (statusOnly) return;

    if (config.isProduction) {
      const refusal = productionRefusal(p, process.env.MIGRATE_CONFIRM?.trim());
      if (refusal) throw new Error(refusal);
    }

    for (const name of p.pending) {
      const f = files.find((x) => x.name === name)!;
      process.stdout.write(`  running  ${name} ... `);
      await client.query(f.sql);
      await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [name, f.checksum]);
      console.info('done');
    }
    if (!p.pending.length) console.info('  nothing to apply');
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}

main()
  .catch((error: Error) => {
    console.error('\nMigration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
