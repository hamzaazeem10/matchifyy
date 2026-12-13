/**
 * The migration runner, shared by the command line (cli/migrate.ts, Render's pre-deploy step) and the server's own
 * start-up (server.ts). Render runs pre-deploy commands only on paid instances, so on the free plan a new version
 * would otherwise go live against an older database. The server therefore applies pending migrations itself at
 * start-up, under the same rule as the command line: in production only when MIGRATE_CONFIRM names the newest
 * pending file (the confirmation that a backup was taken).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool } from '../db.js';
import { plan, productionRefusal, type Plan } from './migratePlan.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'db', 'migrations');
const LOCK_KEY = 4_206_316; // any constant; shared by every migration run

export interface MigrationResult extends Plan {
  /** Files run now. */
  ran: string[];
}

/** Applies pending migrations in name order (or only reports them). Throws, having run nothing, when production refuses. */
export async function runMigrations({ statusOnly = false, confirm = process.env.MIGRATE_CONFIRM?.trim(), print = console }: { statusOnly?: boolean; confirm?: string; print?: Pick<Console, 'info' | 'warn'> } = {}): Promise<MigrationResult> {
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
    for (const n of p.applied) print.info(`  applied  ${n}`);
    for (const n of p.changed) print.warn(`  changed  ${n} (edited after it was applied; not re-run automatically)`);
    for (const n of p.unknown) print.warn(`  unknown  ${n} (recorded in the database, not in this version)`);
    for (const n of p.pending) if (statusOnly) print.info(`  pending  ${n}`);
    const ran: string[] = [];
    if (statusOnly) return { ...p, ran };
    if (config.isProduction) {
      const refusal = productionRefusal(p, confirm);
      if (refusal) throw new Error(refusal);
    }
    for (const name of p.pending) {
      const f = files.find((x) => x.name === name)!;
      await client.query(f.sql);
      await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [name, f.checksum]);
      print.info(`  ran      ${name}`);
      ran.push(name);
    }
    if (!p.pending.length) print.info('  nothing to apply');
    return { ...p, ran };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
