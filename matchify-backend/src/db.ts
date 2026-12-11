import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from './config.js';
import { log } from './logger.js';

export function sslOptions(): pg.PoolConfig['ssl'] {
  if (!config.DATABASE_SSL) return false;
  if (config.DATABASE_CA_CERT) return { ca: readFileSync(config.DATABASE_CA_CERT, 'utf8'), rejectUnauthorized: true };
  if (config.isProduction) {
    log.warn('[db] DATABASE_CA_CERT is not set: the connection is encrypted but the server certificate is not verified.');
  }
  return { rejectUnauthorized: false };
}

// `timestamp without time zone` columns (booked_at, created_at, ...) are written with
// CURRENT_TIMESTAMP by a database running on UTC (Supabase's default), so read them as UTC.
pg.types.setTypeParser(1114, (value) => new Date(`${value.replace(' ', 'T')}Z`));
// numeric -> number. Amounts are PKR with two decimals, well inside double precision.
pg.types.setTypeParser(1700, (value) => Number(value));
// bigint ids -> string, matching the frontend's string ids and avoiding precision loss.
pg.types.setTypeParser(20, (value) => value);
// date -> "YYYY-MM-DD" as stored. The default turns it into a Date at local midnight,
// which shifts the day depending on the server's timezone.
pg.types.setTypeParser(1082, (value) => value);

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: sslOptions(),
  max: 10,
  idleTimeoutMillis: 30_000,
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow>(text: string, params: unknown[] = [], db: Queryable = pool) {
  return db.query<T>(text, params);
}

/** Runs `fn` inside one transaction; rolls back on any error. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
