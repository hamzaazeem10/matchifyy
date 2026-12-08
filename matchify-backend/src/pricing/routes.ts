import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { assertOwnsCourt, assertOwnsGround, hhmm, parseId } from '../venues/access.js';

/*
 * Peak-hour (and off-peak) pricing. An owner sets rules like "Weekday evenings 6–11 PM: +25%" or
 * "Weekend mornings: PKR 2,500 an hour", for a whole facility or one court, optionally only between two dates.
 * New slots get the matching rule's price automatically (a court's own rule beats a facility-wide one; then the
 * newest). Changing rules doesn't touch existing slots until the owner applies them to open slots.
 * Booked slots never change price.
 */
export const pricingRouter = Router();
pricingRouter.use(requireAuth, requireRole('ground_owner'));

const MAX_RULES_PER_FACILITY = 30;
const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface RuleRow {
  rule_id: string;
  ground_id: string;
  ground_name: string;
  court_id: string | null;
  court_name: string | null;
  name: string;
  days: number[];
  start_time: string;
  end_time: string;
  adjust_type: 'percent' | 'fixed';
  adjust_value: string;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  created_at: Date;
  open_slots: number;
}

const RULE_SELECT = `
  SELECT r.rule_id, r.ground_id, g.ground_name, r.court_id, c.court_name, r.name, r.days, r.start_time::text AS start_time,
         r.end_time::text AS end_time, r.adjust_type, r.adjust_value, r.valid_from::text AS valid_from, r.valid_to::text AS valid_to,
         r.is_active, r.created_at,
         (SELECT count(*)::int FROM slots s WHERE s.pricing_rule_id = r.rule_id AND s.status = 'Available' AND (s.slot_date + s.start_time) > app_now()) AS open_slots
    FROM pricing_rules r
    JOIN grounds g ON g.ground_id = r.ground_id
    LEFT JOIN courts c ON c.court_id = r.court_id`;

function toRule(r: RuleRow) {
  return {
    id: r.rule_id,
    facilityId: r.ground_id,
    facilityName: r.ground_name,
    ...(r.court_id ? { courtId: r.court_id, courtName: r.court_name } : {}),
    name: r.name,
    days: r.days.map(Number).sort(),
    startTime: hhmm(r.start_time),
    endTime: r.end_time.startsWith('23:59') ? '24:00' : hhmm(r.end_time),
    adjustType: r.adjust_type,
    adjustValue: Number(r.adjust_value),
    ...(r.valid_from ? { validFrom: r.valid_from } : {}),
    ...(r.valid_to ? { validTo: r.valid_to } : {}),
    active: r.is_active,
    createdAt: r.created_at.toISOString(),
    /** Open, upcoming slots currently priced by this rule. */
    openSlots: r.open_slots,
  };
}

async function loadRule(id: string, ownerId: string, db: Queryable = pool) {
  const { rows } = await db.query<RuleRow>(`${RULE_SELECT} WHERE r.rule_id = $1 AND g.owner_id = $2`, [id, ownerId]);
  if (!rows[0]) throw notFound('That pricing rule no longer exists.');
  return rows[0];
}

const time = (label: string) => z.string({ error: `${label} is required.` }).regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, `${label} is required.`);
const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const ruleBody = z
  .object({
    facilityId: z.union([z.string(), z.number()]).transform(String),
    courtId: z.union([z.string(), z.number(), z.null()]).optional().transform((v) => (v === null || v === undefined || v === '' || v === 'all' ? null : String(v))),
    name: z.string({ error: 'Give the rule a name.' }).trim().min(2, 'Give the rule a name.').max(60, 'Keep the name under 60 characters.'),
    days: z.array(z.number().int().min(1).max(7)).min(1, 'Choose at least one day.').max(7).transform((d) => [...new Set(d)].sort()),
    startTime: time('Start time'),
    endTime: time('End time'),
    adjustType: z.enum(['percent', 'fixed'], { error: 'Choose a percentage or a fixed hourly price.' }),
    adjustValue: z.union([z.string(), z.number()]).transform(Number).refine((v) => Number.isFinite(v), 'Enter a number.'),
    validFrom: optionalDate,
    validTo: optionalDate,
    active: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.endTime <= v.startTime) ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time.' });
    if (v.adjustType === 'percent') {
      if (v.adjustValue === 0) ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Use a change other than 0%.' });
      if (v.adjustValue < -90 || v.adjustValue > 300) ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Use a change between -90% and +300%.' });
    } else if (v.adjustValue <= 0 || v.adjustValue > 1_000_000) {
      ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Enter an hourly price above zero.' });
    }
    if (v.validFrom && v.validTo && v.validTo < v.validFrom) ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'The end date must be on or after the start date.' });
  });

type RuleInput = z.infer<typeof ruleBody>;

/** "24:00" means the end of the day; the database stores it as 23:59:59. */
const dbTime = (t: string) => (t === '24:00' ? '23:59:59' : t);

async function checkTargets(db: Queryable, ownerId: string, body: RuleInput) {
  const facilityId = parseId(body.facilityId, 'Facility');
  await assertOwnsGround(db, facilityId, ownerId);
  if (body.courtId) {
    const courtId = parseId(body.courtId, 'Court');
    await assertOwnsCourt(db, courtId, ownerId);
    const { rowCount } = await db.query('SELECT 1 FROM courts WHERE court_id = $1 AND ground_id = $2', [courtId, facilityId]);
    if (!rowCount) throw badRequest('That court isn’t at this facility.', { courtId: 'Choose a court at this facility.' });
  }
  return facilityId;
}

pricingRouter.get('/rules', async (req, res) => {
  const me = authOf(req).userId;
  const ground = typeof req.query.facility_id === 'string' && req.query.facility_id !== 'all' ? parseId(req.query.facility_id, 'Facility') : null;
  const { rows } = await pool.query<RuleRow>(
    `${RULE_SELECT} WHERE g.owner_id = $1 AND ($2::bigint IS NULL OR r.ground_id = $2)
      ORDER BY g.ground_name, r.is_active DESC, r.start_time, r.rule_id`,
    [me, ground],
  );
  res.json(rows.map(toRule));
});

pricingRouter.post('/rules', async (req, res) => {
  const me = authOf(req).userId;
  const body = ruleBody.parse(req.body);
  const rule = await withTransaction(async (db) => {
    const facilityId = await checkTargets(db, me, body);
    const { rows: n } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM pricing_rules WHERE ground_id = $1', [facilityId]);
    if (n[0]!.n >= MAX_RULES_PER_FACILITY) throw badRequest(`A facility can have up to ${MAX_RULES_PER_FACILITY} pricing rules. Remove one you no longer use.`);
    const { rows } = await db.query<{ rule_id: string }>(
      `INSERT INTO pricing_rules (ground_id, court_id, name, days, start_time, end_time, adjust_type, adjust_value, valid_from, valid_to, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING rule_id`,
      [facilityId, body.courtId, body.name, body.days, dbTime(body.startTime), dbTime(body.endTime), body.adjustType, body.adjustValue, body.validFrom, body.validTo, body.active ?? true],
    );
    return loadRule(rows[0]!.rule_id, me, db);
  });
  res.status(201).json(toRule(rule));
});

pricingRouter.put('/rules/:id', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Pricing rule');
  const body = ruleBody.parse(req.body);
  const rule = await withTransaction(async (db) => {
    await loadRule(id, me, db);
    const facilityId = await checkTargets(db, me, body);
    await db.query(
      `UPDATE pricing_rules SET ground_id = $2, court_id = $3, name = $4, days = $5, start_time = $6, end_time = $7, adjust_type = $8,
              adjust_value = $9, valid_from = $10, valid_to = $11, is_active = coalesce($12, is_active), updated_at = now()
        WHERE rule_id = $1`,
      [id, facilityId, body.courtId, body.name, body.days, dbTime(body.startTime), dbTime(body.endTime), body.adjustType, body.adjustValue, body.validFrom, body.validTo, body.active ?? null],
    );
    return loadRule(id, me, db);
  });
  res.json(toRule(rule));
});

pricingRouter.patch('/rules/:id/status', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Pricing rule');
  const { active } = z.object({ active: z.boolean({ error: 'Choose on or off.' }) }).parse(req.body);
  await loadRule(id, me);
  await pool.query('UPDATE pricing_rules SET is_active = $2, updated_at = now() WHERE rule_id = $1', [id, active]);
  res.json(toRule(await loadRule(id, me)));
});

pricingRouter.delete('/rules/:id', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Pricing rule');
  await loadRule(id, me);
  await pool.query('DELETE FROM pricing_rules WHERE rule_id = $1', [id]);
  res.json({ success: true });
});

/**
 * Re-prices the facility's open, upcoming slots from the current rules: slots a rule now covers get its price,
 * slots no rule covers any more go back to their normal price. Booked and blocked slots don't change.
 */
pricingRouter.post('/apply', async (req, res) => {
  const me = authOf(req).userId;
  const { facilityId } = z.object({ facilityId: z.union([z.string(), z.number()]).transform(String) }).parse(req.body);
  const ground = parseId(facilityId, 'Facility');
  const updated = await withTransaction(async (db) => {
    await assertOwnsGround(db, ground, me);
    const { rowCount } = await db.query(
      `WITH target AS (
         SELECT s.slot_id, coalesce(s.base_price, s.price) AS normal, x.rule_id,
                CASE WHEN x.rule_id IS NULL THEN coalesce(s.base_price, s.price)
                     ELSE price_for_slot(s.court_id, s.slot_date, s.start_time, s.end_time, coalesce(s.base_price, s.price)) END AS new_price
           FROM slots s
           JOIN courts c ON c.court_id = s.court_id
           CROSS JOIN LATERAL (SELECT (pricing_rule_for(s.court_id, s.slot_date, s.start_time)).rule_id) x
          WHERE c.ground_id = $1 AND s.status = 'Available' AND (s.slot_date + s.start_time) > app_now()
            FOR UPDATE OF s
       )
       UPDATE slots s
          SET price = t.new_price,
              base_price = CASE WHEN t.rule_id IS NULL THEN NULL ELSE t.normal END,
              pricing_rule_id = t.rule_id
         FROM target t
        WHERE s.slot_id = t.slot_id
          AND (s.price IS DISTINCT FROM t.new_price OR s.pricing_rule_id IS DISTINCT FROM t.rule_id)`,
      [ground],
    );
    return rowCount ?? 0;
  });
  res.json({ updated });
});

/** What a slot would cost: for the slot form's live hint. */
pricingRouter.get('/preview', async (req, res) => {
  const me = authOf(req).userId;
  const q = z
    .object({
      court_id: z.string(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      start_time: z.string().regex(/^\d{2}:\d{2}$/),
      end_time: z.string().regex(/^\d{2}:\d{2}$/),
      price: z.coerce.number().positive(),
    })
    .parse(req.query);
  const courtId = parseId(q.court_id, 'Court');
  await assertOwnsCourt(pool, courtId, me);
  if (q.end_time <= q.start_time) throw badRequest('End time must be after the start time.');
  const { rows } = await pool.query<{ price: string; rule_id: string | null; name: string | null }>(
    `SELECT price_for_slot($1, $2, $3, $4, $5) AS price, r.rule_id, r.name
       FROM (SELECT (pricing_rule_for($1, $2::date, $3::time)).*) r`,
    [courtId, q.date, q.start_time, q.end_time, q.price],
  );
  const r = rows[0]!;
  res.json({ price: Number(r.price), ...(r.rule_id ? { rule: { id: r.rule_id, name: r.name } } : {}) });
});

export const describeDays = (days: number[]) => days.map((d) => DAY_NAMES[d]).join(', ');
