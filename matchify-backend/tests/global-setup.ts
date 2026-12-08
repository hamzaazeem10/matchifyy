import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { adminUrl, testUrl } from './db-urls.js';

const root = join(import.meta.dirname, '..');

/** Fresh database = the Supabase schema snapshot + every migration, exactly as production gets them. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS matchify_test WITH (FORCE)');
  await admin.query('CREATE DATABASE matchify_test');
  // Supabase runs on UTC; match it so plain `timestamp` columns mean the same thing here as in production.
  await admin.query("ALTER DATABASE matchify_test SET timezone TO 'UTC'");
  await admin.end();

  const db = new pg.Client({ connectionString: testUrl });
  await db.connect();
  await db.query(readFileSync(join(root, 'db/baseline/000_supabase_schema_snapshot.sql'), 'utf8'));
  const migrations = readdirSync(join(root, 'db/migrations')).filter((f) => f.endsWith('.sql')).sort();
  for (const file of migrations) {
    await db.query(readFileSync(join(root, 'db/migrations', file), 'utf8'));
  }
  // Tests move sessions to "a few hours ago" or "in a few minutes". So that never crosses midnight, the test
  // database's clock (app_now) reads about midday whenever the tests run; real time still flows from now().
  const { rows } = await db.query<{ s: number }>(`SELECT extract(epoch FROM (now() AT TIME ZONE 'Asia/Karachi')::time)::int - 12 * 3600 AS s`);
  await db.query(
    `CREATE OR REPLACE FUNCTION public.app_now() RETURNS timestamp without time zone LANGUAGE sql STABLE
     AS $$ SELECT (now() AT TIME ZONE 'Asia/Karachi')::timestamp - make_interval(secs => ${rows[0]!.s}) $$`,
  );
  await db.end();

  return async () => {
    const cleanup = new pg.Client({ connectionString: adminUrl });
    await cleanup.connect();
    await cleanup.query('DROP DATABASE IF EXISTS matchify_test WITH (FORCE)');
    await cleanup.end();
  };
}
