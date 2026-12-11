/*
 * Rate-limit counters shared by every API instance (express-rate-limit Store backed by rate_limit_hits, migration
 * 017). One atomic upsert per hit: a fresh window starts at 1, otherwise the count goes up. With RATE_LIMIT_STORE=memory
 * (development and tests) the library's in-process store is used instead.
 */
import type { IncrementResponse, Options, Store } from 'express-rate-limit';
import { config } from './config.js';
import { pool, type Queryable } from './db.js';
import { log } from './logger.js';

export class PostgresRateLimitStore implements Store {
  /** Counts live in the database, shared across processes. */
  localKeys = false;
  prefix: string;
  private windowMs = 60_000;

  constructor(prefix: string, private readonly db: Queryable = pool) {
    this.prefix = `${prefix}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const { rows } = await this.db.query<{ hits: number; reset_at: Date }>(
      `INSERT INTO rate_limit_hits (key, hits, reset_at) VALUES ($1, 1, now() + ($2 || ' milliseconds')::interval)
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN rate_limit_hits.reset_at <= now() THEN 1 ELSE rate_limit_hits.hits + 1 END,
         reset_at = CASE WHEN rate_limit_hits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_hits.reset_at END
       RETURNING hits, reset_at`,
      [this.prefix + key, String(this.windowMs)],
    );
    // Now and then, clear windows that ended long ago (keeps the table small without a scheduled job).
    if (Math.random() < 0.01) {
      void this.db.query(`DELETE FROM rate_limit_hits WHERE reset_at < now() - interval '1 hour'`).catch((error) => log.warn('[rate-limit] cleanup failed', { error }));
    }
    return { totalHits: rows[0]!.hits, resetTime: rows[0]!.reset_at };
  }

  async decrement(key: string): Promise<void> {
    await this.db.query('UPDATE rate_limit_hits SET hits = greatest(hits - 1, 0) WHERE key = $1', [this.prefix + key]);
  }

  async resetKey(key: string): Promise<void> {
    await this.db.query('DELETE FROM rate_limit_hits WHERE key = $1', [this.prefix + key]);
  }

  async get(key: string): Promise<IncrementResponse | undefined> {
    const { rows } = await this.db.query<{ hits: number; reset_at: Date }>('SELECT hits, reset_at FROM rate_limit_hits WHERE key = $1 AND reset_at > now()', [this.prefix + key]);
    return rows[0] ? { totalHits: rows[0].hits, resetTime: rows[0].reset_at } : undefined;
  }
}

/** The store for a named limiter: shared in the database, or undefined for the library's memory store. */
export function limiterStore(name: string): Store | undefined {
  return config.RATE_LIMIT_STORE === 'database' ? new PostgresRateLimitStore(name) : undefined;
}
