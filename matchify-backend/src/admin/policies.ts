import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, type Queryable } from '../db.js';
import { log } from '../logger.js';

/*
 * Platform policies an administrator can change (proposal: administrators "handle system-level controls and
 * policies"). Until an admin saves something, every value is the default below, which is exactly what the code used
 * before (attendance/rules.ts PENALTIES, ai/predictions.ts thresholds), so nothing changes on its own.
 *
 *   penalties   the no-show ladder: a warning after the first no-show, booking paused after N no-shows in a window
 *               of D days, for 7 / 14 / 30 days (first, second, every later pause)
 *   noShow      the AI no-show risk at which the player gets a reminder 2 hours before, and the owner is alerted
 *
 * Stored as one JSON row in platform_settings (migration 023). Read through a small in-memory copy, refreshed every
 * minute and straight after an admin saves, so the hot paths stay synchronous and other servers catch up within a
 * minute.
 */

export interface Policies {
  penalties: { warnAfterNoShows: number; suspendAfterNoShows: number; windowDays: number; suspensionDays: [number, number, number] };
  noShow: { reminderAt: number; ownerAlertAt: number };
}

export const DEFAULT_POLICIES: Policies = {
  penalties: { warnAfterNoShows: 1, suspendAfterNoShows: 3, windowDays: 30, suspensionDays: [7, 14, 30] },
  noShow: { reminderAt: 0.5, ownerAlertAt: 0.6 },
};

const days = (max: number) => z.number().int('Use whole days.').min(1, 'At least 1 day.').max(max, `At most ${max} days.`);

export const policiesSchema = z
  .object({
    penalties: z
      .object({
        warnAfterNoShows: z.number().int('Use a whole number.').min(1, 'At least 1.').max(10, 'At most 10.'),
        suspendAfterNoShows: z.number().int('Use a whole number.').min(1, 'At least 1.').max(20, 'At most 20.'),
        windowDays: days(365),
        suspensionDays: z.tuple([days(365), days(365), days(365)]),
      })
      .strict(),
    noShow: z
      .object({
        reminderAt: z.number().min(0.05, 'At least 5%.').max(0.95, 'At most 95%.'),
        ownerAlertAt: z.number().min(0.05, 'At least 5%.').max(0.95, 'At most 95%.'),
      })
      .strict(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const [a, b, c] = p.penalties.suspensionDays;
    if (!(a <= b && b <= c)) ctx.addIssue({ code: 'custom', path: ['penalties', 'suspensionDays'], message: 'Each later pause must be at least as long as the one before.' });
    if (p.penalties.warnAfterNoShows > p.penalties.suspendAfterNoShows) {
      ctx.addIssue({ code: 'custom', path: ['penalties', 'warnAfterNoShows'], message: 'The warning must come no later than the pause.' });
    }
  });

const REFRESH_MS = 60_000;
let current: Policies = DEFAULT_POLICIES;
let meta: { updatedAt: string | null; updatedBy: string | null } = { updatedAt: null, updatedBy: null };
let loadedAt = 0;

/** The policies in force (synchronous; see the note at the top). */
export const policies = (): Policies => current;

/** Merges a stored value over the defaults; anything unreadable falls back to the default for that part. */
function merge(stored: unknown): Policies {
  const parsed = policiesSchema.safeParse(stored);
  return parsed.success ? (parsed.data as Policies) : DEFAULT_POLICIES;
}

/** Reads the stored policies into the in-memory copy. Never throws (the defaults stay in force on a failure). */
export async function loadPolicies(db: Queryable = pool): Promise<Policies> {
  try {
    const { rows } = await db.query<{ value: unknown; updated_at: Date; updated_by: string | null }>(
      `SELECT ps.value, ps.updated_at, concat_ws(' ', u.first_name, u.last_name) AS updated_by
         FROM platform_settings ps LEFT JOIN users u ON u.user_id = ps.updated_by WHERE ps.key = 'policies'`,
    );
    current = rows[0] ? merge(rows[0].value) : DEFAULT_POLICIES;
    meta = { updatedAt: rows[0]?.updated_at.toISOString() ?? null, updatedBy: rows[0]?.updated_by || null };
    loadedAt = Date.now();
  } catch (err) {
    log.warn('Could not read platform policies; using the last known values', { error: err instanceof Error ? err.message : String(err) });
  }
  return current;
}

/** Refreshes the copy when it is older than a minute (cheap to call on any request path). */
export async function freshPolicies(db: Queryable = pool): Promise<Policies> {
  if (Date.now() - loadedAt > REFRESH_MS) await loadPolicies(db);
  return current;
}

/** For tests: back to the defaults without touching the database. */
export function resetPoliciesCache(): void {
  current = DEFAULT_POLICIES;
  meta = { updatedAt: null, updatedBy: null };
  loadedAt = 0;
}

export const policiesRouter = Router();
policiesRouter.use(requireAuth, requireRole('admin'));

/** GET /admin/policies — what is in force, the defaults, and who changed it last. */
policiesRouter.get('/', async (_req, res) => {
  await loadPolicies();
  res.json({ policies: current, defaults: DEFAULT_POLICIES, updatedAt: meta.updatedAt, updatedBy: meta.updatedBy });
});

/** PUT /admin/policies — saves the whole set (validated), recorded with who and when. */
policiesRouter.put('/', async (req, res) => {
  const next = policiesSchema.parse(req.body) as Policies;
  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES ('policies', $1::jsonb, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [JSON.stringify(next), authOf(req).userId],
  );
  await loadPolicies();
  res.json({ policies: current, defaults: DEFAULT_POLICIES, updatedAt: meta.updatedAt, updatedBy: meta.updatedBy });
});

/** DELETE /admin/policies — back to the defaults. */
policiesRouter.delete('/', async (_req, res) => {
  await pool.query(`DELETE FROM platform_settings WHERE key = 'policies'`);
  await loadPolicies();
  res.json({ policies: current, defaults: DEFAULT_POLICIES, updatedAt: null, updatedBy: null });
});
