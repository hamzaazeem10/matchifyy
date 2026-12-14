/**
 * No-show & attendance (6.8), database side: cancellation policy lookup, the penalty ladder, the booking guard and
 * no-show detection. Penalties live in penalty_log and are never edited: a revocation is a new 'revoked:<id>' row.
 *
 * penalty_log reasons written here: no_show_auto, warning, suspension:<days>, revoked:<log_id>, late_cancellation,
 * attendance_audit:<old>-><new> (the owner's no_show / no_show_reversed rows are written by the attendance route).
 */
import type { PoolClient } from 'pg';
import { pool, type Queryable } from '../db.js';
import { HttpError, conflict, notFound } from '../errors.js';
import { notify } from '../bookings/actions.js';
import { refreshReliability } from '../people/reliability.js';
import { freshPolicies } from '../admin/policies.js';
import { ownerSettings } from '../bookings/settings.js';
import {
  ATTENDANCE_WINDOW_DAYS,
  NO_SHOW_GRACE_MINUTES,
  PLATFORM_DEFAULT_POLICY,
  cancellationPolicySchema,
  type CancellationPolicy,
} from './rules.js';

// ------------------------------------------------------------------ schema change (docs/attendance_schema_change.sql)
// grounds.cancellation_policy and bookings.cancellation_policy are additive columns that are not applied to the
// shared database yet. Until they are, reads fall back (to_jsonb() never fails on a missing column) and writes are
// skipped, so the API keeps working with today's owner-wide free-cancellation hours.
const columnCache = new Map<string, boolean>();
export async function hasPolicyColumn(table: 'grounds' | 'bookings', db: Queryable = pool): Promise<boolean> {
  const hit = columnCache.get(table);
  if (hit !== undefined) return hit;
  const { rowCount } = await db.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'cancellation_policy'`,
    [table],
  );
  const found = (rowCount ?? 0) > 0;
  if (found) columnCache.set(table, true); // a missing column is re-checked, so applying the SQL needs no restart
  return found;
}

const parsePolicy = (v: unknown): CancellationPolicy | null => {
  const r = cancellationPolicySchema.safeParse(v);
  return r.success ? r.data : null;
};

/** The facility's current policy: its own, else the owner's free-cancellation hours, else the platform default. */
export async function facilityPolicy(groundId: string, db: Queryable = pool): Promise<{ policy: CancellationPolicy; custom: boolean }> {
  const { rows } = await db.query<{ owner_id: string; policy: unknown }>(
    `SELECT g.owner_id, to_jsonb(g) -> 'cancellation_policy' AS policy FROM grounds g WHERE g.ground_id = $1`,
    [groundId],
  );
  if (!rows[0]) throw notFound('Facility not found.');
  const own = parsePolicy(rows[0].policy);
  if (own) return { policy: own, custom: true };
  const s = await ownerSettings(rows[0].owner_id, db);
  return { policy: { ...PLATFORM_DEFAULT_POLICY, freeHours: s.freeCancellationHours }, custom: false };
}

/** Copies the facility's policy onto a new booking, so later edits never change it. Skipped until the column exists. */
export async function snapshotPolicy(bookingId: string, groundId: string, db: Queryable): Promise<void> {
  if (!(await hasPolicyColumn('bookings', db))) return;
  const { policy } = await facilityPolicy(groundId, db);
  await db.query('UPDATE bookings SET cancellation_policy = $2 WHERE booking_id = $1', [bookingId, JSON.stringify(policy)]);
}

export interface BookingCancellationFacts {
  status: string;
  startsAt: Date;
  now: Date;
  amount: number;
  policy: CancellationPolicy;
  snapshot: boolean;
}

/** Everything computeCancellation() needs for one booking; both clocks come from the database (UTC instants). */
export async function cancellationFacts(bookingId: string, db: Queryable = pool): Promise<BookingCancellationFacts> {
  const { rows } = await db.query<{ status: string; starts_at: Date; now: Date; amount: string; ground_id: string; snap: unknown }>(
    `SELECT b.booking_status AS status, (s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi' AS starts_at,
            app_now() AT TIME ZONE 'Asia/Karachi' AS now, coalesce(p.amount, b.amount) AS amount,
            c.ground_id, to_jsonb(b) -> 'cancellation_policy' AS snap
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
       LEFT JOIN payments p ON p.booking_id = b.booking_id
      WHERE b.booking_id = $1
      ORDER BY p.payment_id DESC NULLS LAST LIMIT 1`,
    [bookingId],
  );
  const r = rows[0];
  if (!r) throw notFound('Booking not found. It may have been removed.');
  const snap = parsePolicy(r.snap);
  const policy = snap ?? (await facilityPolicy(r.ground_id, db)).policy;
  return { status: r.status, startsAt: new Date(r.starts_at), now: new Date(r.now), amount: Number(r.amount), policy, snapshot: !!snap };
}

// ------------------------------------------------------------------ penalties
async function scoreOf(userId: string, db: Queryable): Promise<number> {
  const { rows } = await db.query<{ s: string }>('SELECT coalesce(reliability_score, 80) AS s FROM users WHERE user_id = $1', [userId]);
  return Number(rows[0]?.s ?? 80);
}

async function logPenalty(db: Queryable, userId: string, bookingId: string | null, reason: string, source: string, before?: number, after?: number) {
  const b = before ?? (await scoreOf(userId, db));
  const a = after ?? b;
  const { rows } = await db.query<{ log_id: string }>(
    `INSERT INTO penalty_log (user_id, booking_id, reason, score_before, score_after, delta, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING log_id`,
    [userId, bookingId, reason, b, a, a - b, source],
  );
  return rows[0]!.log_id;
}

const NOT_REVOKED = `NOT EXISTS (SELECT 1 FROM penalty_log r WHERE r.user_id = p.user_id AND r.reason = 'revoked:' || p.log_id)`;

/** The booking suspension in force, if any (the one ending last). */
export async function activeSuspension(userId: string, db: Queryable = pool): Promise<{ logId: string; until: Date } | null> {
  const { rows } = await db.query<{ log_id: string; until: Date }>(
    `SELECT p.log_id, p.created_at + make_interval(days => split_part(p.reason, ':', 2)::int) AS until
       FROM penalty_log p
      WHERE p.user_id = $1 AND p.reason LIKE 'suspension:%' AND ${NOT_REVOKED}
        AND p.created_at + make_interval(days => split_part(p.reason, ':', 2)::int) > now()
      ORDER BY until DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ? { logId: rows[0].log_id, until: new Date(rows[0].until) } : null;
}

/** Called from booking creation: a suspended player is refused with the reason and the end date. */
export async function assertCanBook(userId: string, db: Queryable = pool): Promise<void> {
  const s = await activeSuspension(userId, db);
  if (!s) return;
  const day = s.until.toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'long', year: 'numeric' });
  throw new HttpError(403, `Booking is paused until ${day} because of repeated no-shows.`, {
    reason: 'no_show_suspension',
    until: s.until.toISOString(),
  });
}

/**
 * Applies the ladder after a no-show is recorded. Idempotent: the warning is sent once ever, and a suspension only
 * counts no-shows recorded after the previous (unrevoked) suspension, so re-running never punishes twice.
 */
export async function applyPenalties(userId: string, db: Queryable): Promise<{ warned: boolean; suspendedDays: number | null }> {
  // The ladder an admin set in Policies (admin/policies.ts); the defaults match attendance/rules.ts PENALTIES.
  const ladder = (await freshPolicies(db)).penalties;
  const { rows } = await db.query<{ total: number; recent: number; warned: boolean; prior: number; active: boolean }>(
    `WITH last AS (
       SELECT max(p.created_at) AS at, count(*)::int AS n FROM penalty_log p
        WHERE p.user_id = $1 AND p.reason LIKE 'suspension:%' AND ${NOT_REVOKED}
     )
     SELECT (SELECT count(*)::int FROM booking_attendance ba JOIN bookings b ON b.booking_id = ba.booking_id
              WHERE b.user_id = $1 AND ba.status = 'Absent') AS total,
            (SELECT count(*)::int FROM booking_attendance ba JOIN bookings b ON b.booking_id = ba.booking_id JOIN slots s ON s.slot_id = b.slot_id
              WHERE b.user_id = $1 AND ba.status = 'Absent'
                AND (s.slot_date + s.end_time) > app_now() - make_interval(days => $2)
                AND (last.at IS NULL OR ba.marked_at > last.at)) AS recent,
            EXISTS (SELECT 1 FROM penalty_log p WHERE p.user_id = $1 AND p.reason = 'warning') AS warned,
            last.n AS prior,
            EXISTS (SELECT 1 FROM penalty_log p WHERE p.user_id = $1 AND p.reason LIKE 'suspension:%' AND ${NOT_REVOKED}
                     AND p.created_at + make_interval(days => split_part(p.reason, ':', 2)::int) > now()) AS active
       FROM last`,
    [userId, ladder.windowDays],
  );
  const r = rows[0]!;
  let warned = false;
  let suspendedDays: number | null = null;
  if (!r.warned && r.total >= ladder.warnAfterNoShows) {
    await logPenalty(db, userId, null, 'warning', 'system');
    await notify(db as PoolClient, userId, 'No-show warning', 'You missed a booked session. Repeated no-shows pause your bookings, so please cancel in time if you can’t make it.');
    warned = true;
  }
  if (!r.active && r.recent >= ladder.suspendAfterNoShows) {
    suspendedDays = ladder.suspensionDays[Math.min(r.prior, ladder.suspensionDays.length - 1)]!;
    await logPenalty(db, userId, null, `suspension:${suspendedDays}`, 'system');
    await notify(
      db as PoolClient,
      userId,
      'Bookings paused',
      `You missed ${r.recent} sessions in ${ladder.windowDays} days, so booking is paused for ${suspendedDays} days. Your existing bookings stay as they are.`,
    );
  }
  return { warned, suspendedDays };
}

/** An admin lifts a warning or suspension. The original row stays; the revocation is a new audited row. */
export async function revokePenalty(logId: string, adminId: string, db: PoolClient): Promise<void> {
  const { rows } = await db.query<{ user_id: string; reason: string }>('SELECT user_id, reason FROM penalty_log WHERE log_id = $1 FOR UPDATE', [logId]);
  const p = rows[0];
  if (!p || !(p.reason === 'warning' || p.reason.startsWith('suspension:'))) throw notFound('Penalty not found.');
  const { rowCount } = await db.query(`SELECT 1 FROM penalty_log WHERE user_id = $1 AND reason = $2`, [p.user_id, `revoked:${logId}`]);
  if (rowCount) throw conflict('This penalty was already revoked.');
  await logPenalty(db, p.user_id, null, `revoked:${logId}`, `admin:${adminId}`.slice(0, 20));
  if (p.reason.startsWith('suspension:')) await notify(db, p.user_id, 'Bookings restored', 'An administrator lifted your booking pause. You can book again.');
}

/** A player cancelled after the free window (with a partial refund): recorded, not counted as a no-show. */
export async function recordLateCancellation(userId: string, bookingId: string, db: Queryable): Promise<void> {
  const before = await scoreOf(userId, db);
  const logId = await logPenalty(db, userId, bookingId, 'late_cancellation', 'system', before, before);
  // A late cancellation lowers the reliability score (migration 023); record the new score on the same row.
  const after = await refreshReliability(userId, db);
  await db.query('UPDATE penalty_log SET score_after = $2, delta = $3 WHERE log_id = $1', [logId, after, after - before]);
}

// ------------------------------------------------------------------ detection
/**
 * Flags confirmed/completed bookings that ended more than the grace period ago (and less than the attendance
 * window) with no attendance recorded. Cancelled bookings and blocked slots are never flagged; a booking that already
 * has a record is skipped, so running it again changes nothing. Owners can still correct a flag inside the window.
 */
export async function detectNoShows(db: Queryable = pool, onlyUsers: string[] | null = null): Promise<{ flagged: number; users: string[] }> {
  const { rows } = await db.query<{ booking_id: string; user_id: string }>(
    `INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by, no_show_processed, notes)
     SELECT b.booking_id, 'Absent', now(), NULL, true, 'auto: no attendance recorded'
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
      WHERE b.booking_status IN ('Confirmed', 'Completed')
        AND s.status <> 'Blocked'
        AND (s.slot_date + s.end_time) + make_interval(mins => $1) <= app_now()
        AND (s.slot_date + s.end_time) + make_interval(days => $2) > app_now()
        AND NOT EXISTS (SELECT 1 FROM booking_attendance ba WHERE ba.booking_id = b.booking_id)
        AND ($3::bigint[] IS NULL OR b.user_id = ANY($3::bigint[]))
     ON CONFLICT (booking_id) DO NOTHING
     RETURNING booking_id, (SELECT user_id FROM bookings x WHERE x.booking_id = booking_attendance.booking_id) AS user_id`,
    [NO_SHOW_GRACE_MINUTES, ATTENDANCE_WINDOW_DAYS, onlyUsers],
  );
  const users = [...new Set(rows.map((r) => r.user_id))];
  for (const r of rows) {
    const before = await scoreOf(r.user_id, db);
    const after = await refreshReliability(r.user_id, db);
    await logPenalty(db, r.user_id, r.booking_id, 'no_show_auto', 'system', before, after);
  }
  for (const u of users) await applyPenalties(u, db);
  return { flagged: rows.length, users };
}
