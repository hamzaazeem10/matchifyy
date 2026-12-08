/**
 * Applies db/migrations/*.sql in name order and records each one in schema_migrations.
 *   npm run migrate            apply pending migrations
 *   npm run migrate -- --status   list applied / pending without changing anything
 * Each migration file is safe to re-run, so files you already ran by hand in the
 * Supabase SQL Editor can simply be applied again.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'db', 'migrations');
const statusOnly = process.argv.includes('--status');

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;`);

  const applied = new Map(
    (await pool.query<{ filename: string; checksum: string }>('SELECT filename, checksum FROM schema_migrations')).rows.map((r) => [
      r.filename,
      r.checksum,
    ]),
  );
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const sql = readFileSync(join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previous = applied.get(file);

    if (previous === checksum) {
      console.info(`  applied  ${file}`);
      continue;
    }
    if (previous && previous !== checksum) {
      console.warn(`  changed  ${file} (edited after it was applied; not re-run automatically)`);
      continue;
    }
    if (statusOnly) {
      console.info(`  pending  ${file}`);
      continue;
    }
    process.stdout.write(`  running  ${file} ... `);
    await pool.query(sql);
    await pool.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [file, checksum]);
    console.info('done');
  }
}

main()
  .catch((error) => {
    console.error('\nMigration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
