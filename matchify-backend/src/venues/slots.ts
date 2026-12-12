import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { config } from '../config.js';
import { assertOwnsCourt, hhmm, ownerScope, parseId } from './access.js';

export const slotsRouter = Router();
slotsRouter.use(requireAuth, requireRole('ground_owner', 'facility_staff', 'admin'));

export const MAX_BULK_SLOTS = 500;
export const MAX_BULK_DAYS = 62;

interface SlotRow {
  slot_id: string;
  court_id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  price: number;
  base_price: string | null;
  rule_id: string | null;
  rule_name: string | null;
  status: 'Available' | 'Booked' | 'Blocked';
}

function toSlot(row: SlotRow) {
  return {
    id: row.slot_id,
    court_id: row.court_id,
    date: row.slot_date,
    start_time: hhmm(row.start_time),
    end_time: hhmm(row.end_time),
    price: Number(row.price),
    status: row.status.toLowerCase() as 'available' | 'booked' | 'blocked',
    // Set when a peak/off-peak pricing rule changed this slot's price.
    ...(row.rule_id ? { base_price: Number(row.base_price), pricing_rule: { id: row.rule_id, name: row.rule_name ?? 'Pricing rule' } } : {}),
  };
}

const SLOT_COLUMNS = `s.slot_id, s.court_id, s.slot_date, s.start_time, s.end_time, s.price, s.status, s.base_price,
  s.pricing_rule_id AS rule_id, (SELECT pr.name FROM pricing_rules pr WHERE pr.rule_id = s.pricing_rule_id) AS rule_name`;

async function loadSlot(id: string, db: Queryable = pool) {
  const { rows } = await db.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM slots s WHERE s.slot_id = $1`, [id]);
  if (!rows[0]) throw notFound('Slot not found. It may have been removed.');
  return rows[0];
}

/** "18:30" -> "6:30 PM", matching the web app's wording. */
function time12(time: string): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const minutes = (t: string) => {
  const [h = 0, m = 0] = t.split(':').map(Number);
  return h * 60 + m;
};

const dateField = z.string({ error: 'Date is required.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Date is required.');
const timeField = (label: string) =>
  z.string({ error: `${label} is required.` }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, `${label} is required.`);
const priceField = z.union([z.string(), z.number()]).transform(Number).refine((v) => Number.isFinite(v) && v > 0, 'Price must be greater than zero.')
  .refine((v) => v <= 1_000_000, 'Price is too high.');

const allowedLengths = () => config.slotDurations.join(', ');
/** Slot length in minutes; an end of 23:59 means midnight (times can't be written as 24:00). */
const lengthOf = (start: string, end: string) => (end === '23:59' ? 24 * 60 : minutes(end)) - minutes(start);
const isAllowedLength = (mins: number) => config.slotDurations.includes(mins);
/** The court id is read separately (courtIdFrom); listed here so unknown fields can be refused. */
const courtIdField = z.union([z.string(), z.number()]).optional();

const windowBody = z
  .object({
    court_id: courtIdField,
    date: dateField,
    start_time: timeField('Start time'),
    end_time: timeField('End time'),
    price: priceField,
    /** Let the facility's peak / off-peak rules adjust the price (default yes). */
    apply_pricing: z.boolean().optional(),
  })
  .strict()
  .refine((v) => minutes(v.end_time) > minutes(v.start_time), { message: 'End time must be after the start time.', path: ['end_time'] })
  .refine((v) => minutes(v.end_time) <= minutes(v.start_time) || isAllowedLength(lengthOf(v.start_time, v.end_time)), {
    message: `A slot must last one of: ${allowedLengths()} minutes.`,
    path: ['end_time'],
  });

function courtIdFrom(body: unknown): string {
  const raw = (body as { court_id?: unknown } | undefined)?.court_id;
  if (raw === undefined || raw === null || raw === '') throw badRequest('Court is required.', { court_id: 'Court is required.' });
  return parseId(String(raw), 'Court');
}

const BOOKED_MESSAGE = 'This slot is booked. Booked slots are managed from Bookings and can’t be changed here.';

/** Rejects past dates, and times that have already started today (Matchify local time). */
async function assertNotPast(db: Queryable, date: string, startTime: string) {
  const { rows } = await db.query<{ past_day: boolean; started: boolean }>(
    `SELECT $1::date < app_now()::date AS past_day, ($1::date + $2::time) <= app_now() AS started`,
    [date, startTime],
  );
  if (rows[0]!.past_day) throw badRequest('Slots cannot be created in the past.');
  if (rows[0]!.started) throw badRequest('That time has already passed today.');
}

/** Court must be active and its facility open. */
async function assertCourtOperating(db: Queryable, courtId: string) {
  const { rows } = await db.query<{ court_name: string; court_status: string; ground_name: string; operating_status: string }>(
    `SELECT c.court_name, c.court_status, g.ground_name, g.operating_status
       FROM courts c JOIN grounds g ON g.ground_id = c.ground_id WHERE c.court_id = $1`,
    [courtId],
  );
  const row = rows[0];
  if (!row) throw notFound('That court no longer exists.');
  if (row.court_status !== 'active') {
    throw conflict(`${row.court_name} is ${row.court_status === 'maintenance' ? 'under maintenance' : 'inactive'}, so slots can't be created for it.`);
  }
  if (row.operating_status !== 'active') throw conflict(`${row.ground_name} is not currently open, so slots can't be created for it.`);
}

/** Friendly message before the database's own overlap rule (slots_no_overlap) would reject it. */
async function assertNoOverlap(db: Queryable, courtId: string, date: string, start: string, end: string, exceptId: string | null) {
  const { rows } = await db.query<{ start_time: string; end_time: string }>(
    `SELECT start_time, end_time FROM slots
      WHERE court_id = $1 AND slot_date = $2 AND start_time < $4::time AND end_time > $3::time
        AND ($5::bigint IS NULL OR slot_id <> $5::bigint)
      ORDER BY start_time LIMIT 1`,
    [courtId, date, start, end, exceptId],
  );
  const clash = rows[0];
  if (clash) {
    throw conflict(`This court already has a slot from ${time12(hhmm(clash.start_time))} to ${time12(hhmm(clash.end_time))} on this date.`);
  }
}

/** Loads a slot the caller owns, refusing booked slots for changes. */
async function editableSlot(db: Queryable, id: string, userId: string) {
  const { rows } = await db.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS} FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE s.slot_id = $1 AND manages_ground(g.ground_id, $2) FOR UPDATE OF s`,
    [id, userId],
  );
  const slot = rows[0];
  if (!slot) throw notFound('Slot not found. It may have been removed.');
  if (slot.status === 'Booked') throw conflict(BOOKED_MESSAGE);
  return slot;
}

slotsRouter.get('/', async (req, res) => {
  const { userId, isAdmin } = ownerScope(req);
  const { date } = z.object({ date: dateField }).parse(req.query);
  const { rows } = await pool.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS} FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE s.slot_date = $1 AND ($2::boolean OR manages_ground(g.ground_id, $3))
      ORDER BY s.start_time, s.court_id`,
    [date, isAdmin, userId],
  );
  res.json(rows.map(toSlot));
});

slotsRouter.post('/', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const courtId = courtIdFrom(req.body);
  const body = windowBody.parse(req.body);

  const slot = await withTransaction(async (db) => {
    await assertOwnsCourt(db, courtId, userId);
    await assertCourtOperating(db, courtId);
    await assertNotPast(db, body.date, body.start_time);
    await assertNoOverlap(db, courtId, body.date, body.start_time, body.end_time, null);
    const { rows } = await db.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, base_price, pricing_rule_id)
       SELECT $1, $2, $3, $4,
              CASE WHEN r.rule_id IS NULL THEN $5 ELSE price_for_slot($1, $2, $3, $4, $5) END,
              CASE WHEN r.rule_id IS NULL THEN NULL ELSE $5 END,
              r.rule_id
         FROM (SELECT CASE WHEN $6 THEN (pricing_rule_for($1, $2::date, $3::time)).rule_id END AS rule_id) r
       RETURNING slot_id`,
      [courtId, body.date, body.start_time, body.end_time, body.price, body.apply_pricing ?? true],
    );
    return loadSlot(rows[0]!.slot_id, db);
  });
  res.status(201).json(toSlot(slot));
});

slotsRouter.put('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Slot');
  const body = windowBody.parse(req.body);

  const slot = await withTransaction(async (db) => {
    const existing = await editableSlot(db, id, userId);
    await assertNotPast(db, body.date, body.start_time);
    await assertNoOverlap(db, existing.court_id, body.date, body.start_time, body.end_time, id);
    // A price typed in by the owner is final: no rule adjusts it afterwards.
    await db.query('UPDATE slots SET slot_date = $2, start_time = $3, end_time = $4, price = $5, base_price = NULL, pricing_rule_id = NULL WHERE slot_id = $1', [
      id,
      body.date,
      body.start_time,
      body.end_time,
      body.price,
    ]);
    return loadSlot(id, db);
  });
  res.json(toSlot(slot));
});

slotsRouter.patch('/:id/status', requireRole('ground_owner', 'facility_staff'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Slot');
  const { status } = z.object({ status: z.enum(['available', 'blocked'], { error: 'Choose available or blocked.' }) }).parse(req.body);

  const slot = await withTransaction(async (db) => {
    await editableSlot(db, id, userId);
    await db.query('UPDATE slots SET status = $2 WHERE slot_id = $1', [id, status === 'available' ? 'Available' : 'Blocked']);
    return loadSlot(id, db);
  });
  res.json(toSlot(slot));
});

slotsRouter.delete('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Slot');
  await withTransaction(async (db) => {
    await editableSlot(db, id, userId);
    const { rowCount } = await db.query('SELECT 1 FROM bookings WHERE slot_id = $1 LIMIT 1', [id]);
    if (rowCount) throw conflict('This slot has past bookings, so it can’t be deleted. Block it instead.');
    await db.query('DELETE FROM slots WHERE slot_id = $1', [id]);
  });
  res.json({ success: true });
});

const bulkBody = z
  .object({
    court_id: courtIdField,
    start_date: dateField,
    end_date: dateField,
    start_time: timeField('Start time'),
    end_time: timeField('End time'),
    duration_minutes: z.union([z.string(), z.number()]).transform(Number)
      .refine((v) => Number.isInteger(v) && isAllowedLength(v), { message: `Slot length must be one of: ${allowedLengths()} minutes.` }),
    price: priceField,
    apply_pricing: z.boolean().optional(),
    /** skip_overlaps (default): windows that clash with existing slots are skipped and counted.
     *  all_or_nothing: any clash cancels the whole request (409) and nothing is created. */
    mode: z.enum(['skip_overlaps', 'all_or_nothing']).optional().default('skip_overlaps'),
  })
  .strict()
  .refine((v) => v.end_date >= v.start_date, { message: 'End date must be on or after the start date.', path: ['end_date'] })
  .refine((v) => minutes(v.end_time) > minutes(v.start_time), { message: 'End time must be after the start time.', path: ['end_time'] });

/**
 * Creates back-to-back slots for every day in the range. Windows that overlap an existing
 * slot are skipped (the database's overlap rule decides), and the counts are reported.
 */
slotsRouter.post('/bulk', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const courtId = courtIdFrom(req.body);
  const body = bulkBody.parse(req.body);

  const days = Math.round((Date.parse(`${body.end_date}T00:00:00Z`) - Date.parse(`${body.start_date}T00:00:00Z`)) / 86_400_000) + 1;
  if (days > MAX_BULK_DAYS) throw badRequest(`Choose a range of ${MAX_BULK_DAYS} days or fewer.`);
  const perDay = Math.floor((minutes(body.end_time) - minutes(body.start_time)) / body.duration_minutes);
  if (perDay === 0) throw badRequest('That time window is shorter than one slot.');
  if (perDay * days > MAX_BULK_SLOTS) throw badRequest(`That would create more than ${MAX_BULK_SLOTS} slots at once. Try a shorter range.`);

  const result = await withTransaction(async (db) => {
    await assertOwnsCourt(db, courtId, userId);
    await assertCourtOperating(db, courtId);
    const { rows: past } = await db.query<{ past: boolean }>('SELECT $1::date < app_now()::date AS past', [body.start_date]);
    if (past[0]!.past) throw badRequest('Slots cannot be created in the past.');

    const { rowCount } = await db.query(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, base_price, pricing_rule_id)
       SELECT $1, x.day, x.start_t, x.end_t,
              CASE WHEN x.rule_id IS NULL THEN $6 ELSE price_for_slot($1, x.day, x.start_t, x.end_t, $6) END,
              CASE WHEN x.rule_id IS NULL THEN NULL ELSE $6 END,
              x.rule_id
         FROM (
           SELECT d::date AS day, w.start_t, (w.start_t + make_interval(mins => $5))::time AS end_t,
                  CASE WHEN $8 THEN (pricing_rule_for($1, d::date, w.start_t)).rule_id END AS rule_id
             FROM generate_series($2::date, $3::date, interval '1 day') AS d
            CROSS JOIN LATERAL (
              SELECT ($4::time + make_interval(mins => n * $5))::time AS start_t
                FROM generate_series(0, $7 - 1) AS n
            ) AS w
            WHERE d::date + w.start_t > app_now()
         ) x
       ${body.mode === 'all_or_nothing' ? '' : 'ON CONFLICT DO NOTHING'}`,
      [courtId, body.start_date, body.end_date, body.start_time, body.duration_minutes, body.price, perDay, body.apply_pricing ?? true],
    );
    const created = rowCount ?? 0;
    return { created, skipped: perDay * days - created };
  });
  res.status(201).json(result);
});
