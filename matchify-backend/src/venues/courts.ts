import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { resolveSportIds, sportSlug } from '../sports.js';
import { assertOwnsCourt, assertOwnsGround, ownerScope, parseId } from './access.js';
import { listSports } from '../sports.js';
import { assertCapacityFitsMatches, assertNoUpcomingBookings, capacityProblem, listWindow } from './rules.js';

export const courtsRouter = Router();
courtsRouter.use(requireAuth, requireRole('ground_owner', 'facility_staff', 'admin'));

type CourtStatus = 'active' | 'maintenance' | 'inactive';

interface CourtRow {
  court_id: string;
  ground_id: string;
  sport_name: string;
  court_name: string;
  court_type: string | null;
  is_indoor: boolean;
  description: string | null;
  capacity: number | null;
  court_status: CourtStatus;
  price_per_hour: number;
  created_at: Date;
  todays_bookings: number;
  slots_today: number;
}

const COURT_SELECT = `
  SELECT c.court_id, c.ground_id, s.sport_name, c.court_name, c.court_type, c.is_indoor, c.description,
         c.capacity, c.court_status, c.price_per_hour, c.created_at,
         (SELECT count(*)::int FROM bookings b JOIN slots sl ON sl.slot_id = b.slot_id
           WHERE sl.court_id = c.court_id AND sl.slot_date = app_now()::date
             AND b.booking_status IN ('Pending', 'Confirmed', 'Completed')) AS todays_bookings,
         (SELECT count(*)::int FROM slots sl WHERE sl.court_id = c.court_id AND sl.slot_date = app_now()::date) AS slots_today
  FROM courts c
  JOIN sports s ON s.sport_id = c.sport_id
  JOIN grounds g ON g.ground_id = c.ground_id`;

function toCourt(row: CourtRow) {
  const sport = { id: sportSlug(row.sport_name), name: row.sport_name };
  return {
    id: row.court_id,
    ground_id: row.ground_id,
    sport_id: sport.id,
    name: row.court_name,
    surface_type: row.court_type ?? 'Standard',
    is_indoor: row.is_indoor,
    description: row.description ?? '',
    ...(row.capacity !== null ? { capacity: row.capacity } : {}),
    status: row.court_status,
    base_price_per_hour: Number(row.price_per_hour),
    created_at: row.created_at.toISOString(),
    sport,
    todaysBookingsCount: row.todays_bookings,
    totalSlotsToday: row.slots_today,
  };
}

async function loadCourt(id: string, db: Queryable = pool) {
  const { rows } = await db.query<CourtRow>(`${COURT_SELECT} WHERE c.court_id = $1`, [id]);
  if (!rows[0]) throw notFound('Court not found.');
  return toCourt(rows[0]);
}

const statusField = z.enum(['active', 'maintenance', 'inactive'], { error: 'Status is required.' });
const positiveNumber = (message: string) =>
  z.union([z.string(), z.number()]).transform((v) => Number(v)).refine((v) => Number.isFinite(v) && v > 0, message);

/** Same fields and messages as the web form (CourtFormValues). */
const courtBody = z.object({
  facilityId: z.string({ error: 'Facility is required.' }).min(1, 'Facility is required.'),
  name: z.string().trim().min(1, 'Court name is required.').max(100, 'Court name is too long.'),
  sportId: z.string({ error: 'Sport is required.' }).min(1, 'Sport is required.'),
  courtType: z.string().trim().min(1, 'Court type is required.').max(50),
  isIndoor: z.enum(['indoor', 'outdoor'], { error: 'Select Indoor or Outdoor.' }),
  capacity: positiveNumber('Capacity must be a positive number.').refine((v) => Number.isInteger(v) && v <= 1000, 'Capacity must be a whole number.'), // sport limit: checkCapacity
  pricePerHour: positiveNumber('Price must be a positive number.').refine((v) => v <= 1_000_000, 'Price is too high.'),
  description: z.string().trim().max(2000).optional().default(''),
  status: statusField,
}).strict(); // unknown fields are refused, never silently applied

/** The capacity must suit the sport (a padel court doesn't hold 10). 400 with the field, like other validation. */
async function checkCapacity(sportSlugValue: string, capacity: number) {
  const sport = (await listSports()).find((s) => s.id === sportSlugValue);
  const problem = sport ? capacityProblem(sport.name, capacity) : null;
  if (problem) throw new HttpError(400, problem, { capacity: problem });
}

/** Locks the facility row so two simultaneous court saves can't both pass the duplicate-name check. */
async function lockGround(db: Queryable, groundId: string) {
  await db.query('SELECT 1 FROM grounds WHERE ground_id = $1 FOR UPDATE', [groundId]);
}

async function assertUniqueName(db: Queryable, groundId: string, name: string, exceptId: string | null) {
  const { rowCount } = await db.query(
    'SELECT 1 FROM courts WHERE ground_id = $1 AND lower(court_name) = lower($2) AND ($3::bigint IS NULL OR court_id <> $3::bigint)',
    [groundId, name, exceptId],
  );
  if (rowCount) throw conflict(`This facility already has a court called "${name}".`);
}

/** A court's sport is always offered by its facility. */
async function offerSport(db: Queryable, groundId: string, sportId: number) {
  await db.query('INSERT INTO ground_sports (ground_id, sport_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [groundId, sportId]);
}

courtsRouter.get('/', async (req, res) => {
  const { userId, isAdmin } = ownerScope(req);
  const { limit, offset } = listWindow(req.query);
  const { rows } = await pool.query<CourtRow & { total: number }>(
    `${COURT_SELECT.replace('SELECT c.court_id,', 'SELECT count(*) OVER ()::int AS total, c.court_id,')}
      WHERE ($1::boolean OR manages_ground(g.ground_id, $2)) ORDER BY g.ground_name, c.court_name LIMIT $3 OFFSET $4`,
    [isAdmin, userId, limit, offset],
  );
  res.setHeader('X-Total-Count', String(rows[0]?.total ?? 0));
  res.json(rows.map(toCourt));
});

courtsRouter.post('/', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const body = courtBody.parse(req.body);
  const groundId = parseId(body.facilityId, 'Facility');
  const [sportId] = await resolveSportIds([body.sportId]);
  await checkCapacity(body.sportId, body.capacity);

  const court = await withTransaction(async (db) => {
    await assertOwnsGround(db, groundId, userId);
    await lockGround(db, groundId);
    await assertUniqueName(db, groundId, body.name, null);
    await offerSport(db, groundId, sportId!);
    const { rows } = await db.query<{ court_id: string }>(
      `INSERT INTO courts (ground_id, sport_id, court_name, description, capacity, price_per_hour, court_status, court_type, is_indoor)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING court_id`,
      [groundId, sportId, body.name, body.description, body.capacity, body.pricePerHour, body.status, body.courtType, body.isIndoor === 'indoor'],
    );
    return loadCourt(rows[0]!.court_id, db);
  });
  res.status(201).json(court);
});

courtsRouter.put('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Court');
  const body = courtBody.parse(req.body);
  const groundId = parseId(body.facilityId, 'Facility');
  const [sportId] = await resolveSportIds([body.sportId]);

  const court = await withTransaction(async (db) => {
    await assertOwnsCourt(db, id, userId);
    await assertOwnsGround(db, groundId, userId);
    await lockGround(db, groundId);
    const { rows: current } = await db.query<{ ground_id: string; sport_id: number; capacity: number | null; court_status: CourtStatus }>(
      'SELECT ground_id, sport_id, capacity, court_status FROM courts WHERE court_id = $1 FOR UPDATE',
      [id],
    );
    const before = current[0]!;
    // Checked when the capacity or sport changes, so a court saved before this rule can still have its price edited.
    if (before.capacity !== body.capacity || before.sport_id !== sportId) await checkCapacity(body.sportId, body.capacity);
    if (before.ground_id !== groundId || before.sport_id !== sportId) {
      // Existing slots were priced and offered for the old facility/sport.
      const { rowCount } = await db.query('SELECT 1 FROM slots WHERE court_id = $1 LIMIT 1', [id]);
      if (rowCount) throw conflict('This court already has slots, so its facility and sport can’t be changed. Create a new court instead.');
    }
    await assertUniqueName(db, groundId, body.name, id);
    if (before.capacity === null || body.capacity < before.capacity) await assertCapacityFitsMatches(db, id, body.capacity);
    if (body.status !== 'active' && before.court_status !== body.status) {
      await assertNoUpcomingBookings(db, { courtId: id }, body.status === 'inactive' ? 'made inactive' : 'put under maintenance');
    }
    await offerSport(db, groundId, sportId!);
    await db.query(
      `UPDATE courts SET ground_id = $2, sport_id = $3, court_name = $4, description = $5, capacity = $6,
                         price_per_hour = $7, court_status = $8, court_type = $9, is_indoor = $10
        WHERE court_id = $1`,
      [id, groundId, sportId, body.name, body.description, body.capacity, body.pricePerHour, body.status, body.courtType, body.isIndoor === 'indoor'],
    );
    return loadCourt(id, db);
  });
  res.json(court);
});

courtsRouter.patch('/:id/status', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Court');
  const { status } = z.object({ status: statusField }).strict().parse(req.body);
  const court = await withTransaction(async (db) => {
    await assertOwnsCourt(db, id, userId);
    const { rows } = await db.query<{ court_status: CourtStatus }>('SELECT court_status FROM courts WHERE court_id = $1 FOR UPDATE', [id]);
    if (status !== 'active' && rows[0]?.court_status !== status) {
      await assertNoUpcomingBookings(db, { courtId: id }, status === 'inactive' ? 'made inactive' : 'put under maintenance');
    }
    await db.query('UPDATE courts SET court_status = $2 WHERE court_id = $1', [id, status]);
    return loadCourt(id, db);
  });
  res.json(court);
});

courtsRouter.delete('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Court');
  await withTransaction(async (db) => {
    await assertOwnsCourt(db, id, userId);
    const { rowCount } = await db.query(
      'SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id WHERE s.court_id = $1 LIMIT 1',
      [id],
    );
    if (rowCount) throw conflict('This court has booking history, so it can’t be deleted. Mark it inactive instead.');
    await db.query('DELETE FROM courts WHERE court_id = $1', [id]);
  });
  res.json({ success: true });
});
