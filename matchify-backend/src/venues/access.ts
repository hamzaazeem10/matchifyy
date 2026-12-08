import type { Request } from 'express';
import { authOf } from '../auth/middleware.js';
import type { Queryable } from '../db.js';
import { notFound } from '../errors.js';

/**
 * Owners see and change only their own venues; admins can read every venue.
 * A venue that belongs to someone else is reported as "not found", so ids cannot be probed.
 */
export function ownerScope(req: Request): { userId: string; isAdmin: boolean } {
  const auth = authOf(req);
  return { userId: auth.userId, isAdmin: auth.role === 'admin' };
}

/** Ids from the URL are numeric strings; anything else can't exist. */
export function parseId(value: string | string[] | undefined, label: string): string {
  if (typeof value !== 'string' || !/^\d{1,18}$/.test(value)) throw notFound(`${label} not found.`);
  return value;
}

export async function assertOwnsGround(db: Queryable, groundId: string, userId: string): Promise<void> {
  const { rowCount } = await db.query('SELECT 1 FROM grounds WHERE ground_id = $1 AND owner_id = $2', [groundId, userId]);
  if (!rowCount) throw notFound('Facility not found.');
}

/** The owner or a current member of staff. */
export async function managesGround(db: Queryable, groundId: string, userId: string): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>('SELECT manages_ground($1, $2) AS ok', [groundId, userId]);
  return rows[0]!.ok;
}

export async function assertOwnsCourt(db: Queryable, courtId: string, userId: string): Promise<void> {
  const { rowCount } = await db.query(
    'SELECT 1 FROM courts c JOIN grounds g ON g.ground_id = c.ground_id WHERE c.court_id = $1 AND g.owner_id = $2',
    [courtId, userId],
  );
  if (!rowCount) throw notFound('Court not found.');
}

/** "10:00:00" -> "10:00" */
export function hhmm(time: string): string {
  return time.slice(0, 5);
}
