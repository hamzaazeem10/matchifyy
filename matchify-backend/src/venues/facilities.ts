import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireVerifiedEmail } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { resolveSportIds, sportSlug } from '../sports.js';
import { emailField } from '../validation.js';
import { assertOwnsGround, managesGround, ownerScope, parseId } from './access.js';
import { amenitiesField } from './amenities.js';
import { DETAIL_COLUMNS, detailFields, loadDetails, resolveDetails, saveDetails, toDetails, type DetailRow } from './details.js';
import { assertNoUpcomingBookings, listWindow } from './rules.js';

export const facilitiesRouter = Router();
facilitiesRouter.use(requireAuth, requireRole('ground_owner', 'facility_staff', 'admin'));

type FacilityStatus = 'active' | 'temporarily_closed' | 'inactive';

interface FacilityRow extends DetailRow {
  ground_id: string;
  owner_id: string;
  ground_name: string;
  description: string | null;
  address: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  contact_phone: string | null;
  contact_email: string | null;
  rating: number;
  total_reviews: number;
  operating_status: FacilityStatus;
  approval_status: 'pending' | 'approved' | 'rejected';
  amenities: string[];
  created_at: Date;
  sports: { sport_name: string }[];
  courts_count: number;
  starting_price: number;
  todays_bookings: number;
}

const FACILITY_SELECT = `
  SELECT g.ground_id, g.owner_id, g.ground_name, g.description, g.address, g.city, g.latitude, g.longitude,
         g.contact_phone, g.contact_email, g.rating, g.total_reviews, g.operating_status, g.approval_status, g.amenities, g.created_at,
         ${DETAIL_COLUMNS},
         coalesce((SELECT json_agg(json_build_object('sport_name', s.sport_name) ORDER BY s.sport_id)
                     FROM ground_sports gs JOIN sports s ON s.sport_id = gs.sport_id
                    WHERE gs.ground_id = g.ground_id), '[]'::json) AS sports,
         (SELECT count(*)::int FROM courts c WHERE c.ground_id = g.ground_id) AS courts_count,
         coalesce((SELECT min(c.price_per_hour) FROM courts c WHERE c.ground_id = g.ground_id AND c.court_status = 'active'),
                  (SELECT min(c.price_per_hour) FROM courts c WHERE c.ground_id = g.ground_id), 0) AS starting_price,
         (SELECT count(*)::int
            FROM bookings b
            JOIN slots sl ON sl.slot_id = b.slot_id
            JOIN courts c ON c.court_id = sl.court_id
           WHERE c.ground_id = g.ground_id
             AND sl.slot_date = app_now()::date
             AND b.booking_status IN ('Pending', 'Confirmed', 'Completed')) AS todays_bookings
  FROM grounds g`;

function toFacility(row: FacilityRow) {
  return {
    id: row.ground_id,
    owner_id: row.owner_id,
    name: row.ground_name,
    description: row.description ?? '',
    address: row.address,
    city: row.city,
    ...(row.latitude !== null ? { latitude: row.latitude } : {}),
    ...(row.longitude !== null ? { longitude: row.longitude } : {}),
    status: row.operating_status,
    approvalStatus: row.approval_status,
    created_at: row.created_at.toISOString(),
    phone: row.contact_phone ?? '',
    email: row.contact_email ?? '',
    sports: row.sports.map((s) => ({ id: sportSlug(s.sport_name), name: s.sport_name })),
    amenities: row.amenities ?? [],
    ...toDetails(row),
    courtsCount: row.courts_count,
    rating: Number(row.rating),
    reviewsCount: row.total_reviews,
    todaysBookingsCount: row.todays_bookings,
    startingPricePerHour: Number(row.starting_price),
  };
}

export async function loadFacility(id: string, db: Queryable = pool) {
  const { rows } = await db.query<FacilityRow>(`${FACILITY_SELECT} WHERE g.ground_id = $1`, [id]);
  if (!rows[0]) throw notFound('Facility not found.');
  return toFacility(rows[0]);
}

const statusField = z.enum(['active', 'temporarily_closed', 'inactive'], { error: 'Choose a status.' });

/** Matches the web form, where coordinates are typed as text and may be left blank. */
const coordinate = (min: number, max: number, label: string) =>
  z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => (v === null || v === undefined || String(v).trim() === '' ? null : Number(v)))
    .refine((v) => v === null || (Number.isFinite(v) && v >= min && v <= max), `${label} must be between ${min} and ${max}.`);

const facilityBody = z.object({
  name: z.string().trim().min(3, 'Name must be at least 3 characters.').max(150, 'Name is too long.'),
  description: z.string().trim().max(2000, 'Description is too long.').optional().default(''),
  address: z.string().trim().min(1, 'Address is required.').max(300, 'Address is too long.'),
  city: z.string().trim().min(1, 'City is required.').max(100, 'City is too long.'),
  phone: z
    .string()
    .trim()
    .min(1, 'Phone number is required.')
    .max(20, 'Phone number is too long.')
    .regex(/^\+?[0-9][0-9\s\-()]{5,}$/, 'Enter a valid phone number.'),
  email: emailField,
  latitude: coordinate(-90, 90, 'Latitude'),
  longitude: coordinate(-180, 180, 'Longitude'),
  sportIds: z.array(z.string()).min(1, 'Select at least one sport offered.').max(20),
  status: statusField.optional().default('active'),
  amenities: amenitiesField,
  ...detailFields,
}).strict() // unknown fields (owner_id, approval_status...) are refused, never silently applied
  // A map pin is a pair: half a coordinate would put the venue nowhere (the web form checks this too).
  .refine((b) => (b.latitude === null) === (b.longitude === null), { message: 'Send both latitude and longitude, or neither.', path: ['longitude'] });

/** Same owner, same name and address (any letter case): a second copy of a venue they already listed. */
async function assertNotDuplicate(db: Queryable, ownerId: string, name: string, address: string, exceptId: string | null) {
  // Serialises this owner's facility writes, so two simultaneous submissions can't both pass the check.
  await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [ownerId]);
  const { rowCount } = await db.query(
    `SELECT 1 FROM grounds WHERE owner_id = $1 AND is_active AND lower(trim(ground_name)) = lower($2) AND lower(trim(address)) = lower($3)
        AND ($4::bigint IS NULL OR ground_id <> $4::bigint)`,
    [ownerId, name, address, exceptId],
  );
  if (rowCount) throw conflict('You already have a facility with this name at this address.', { name: 'Already listed at this address.' });
}

/** Taking an open facility out of service (closed or inactive) must not strand players who already booked. */
async function assertCanChangeStatus(db: Queryable, groundId: string, next: FacilityStatus) {
  if (next === 'active') return;
  const { rows } = await db.query<{ operating_status: FacilityStatus }>('SELECT operating_status FROM grounds WHERE ground_id = $1 FOR UPDATE', [groundId]);
  if (rows[0]?.operating_status === next) return;
  await assertNoUpcomingBookings(db, { groundId }, next === 'inactive' ? 'made inactive' : 'closed');
}

async function setFacilitySports(db: Queryable, groundId: string, sportIds: number[]) {
  // A sport cannot be dropped while one of the facility's courts still offers it.
  const { rows } = await db.query<{ court_name: string; sport_name: string }>(
    `SELECT c.court_name, s.sport_name FROM courts c JOIN sports s ON s.sport_id = c.sport_id
      WHERE c.ground_id = $1 AND NOT (c.sport_id = ANY($2::smallint[]))
      ORDER BY c.court_name`,
    [groundId, sportIds],
  );
  if (rows.length) {
    const first = rows[0]!;
    throw conflict(`${first.court_name} is a ${first.sport_name} court, so ${first.sport_name} can't be removed from this facility.`);
  }
  await db.query('DELETE FROM ground_sports WHERE ground_id = $1 AND NOT (sport_id = ANY($2::smallint[]))', [groundId, sportIds]);
  await db.query(
    'INSERT INTO ground_sports (ground_id, sport_id) SELECT $1, unnest($2::smallint[]) ON CONFLICT DO NOTHING',
    [groundId, sportIds],
  );
}

facilitiesRouter.get('/', async (req, res) => {
  const { userId, isAdmin } = ownerScope(req);
  const { limit, offset } = listWindow(req.query);
  const { rows } = await pool.query<FacilityRow & { total: number }>(
    `SELECT f.*, count(*) OVER ()::int AS total FROM (${FACILITY_SELECT} WHERE ($1::boolean OR manages_ground(g.ground_id, $2))) f
      ORDER BY f.created_at DESC, f.ground_id DESC LIMIT $3 OFFSET $4`,
    [isAdmin, userId, limit, offset],
  );
  res.setHeader('X-Total-Count', String(rows[0]?.total ?? 0));
  res.json(rows.map(toFacility));
});

facilitiesRouter.get('/:id', async (req, res) => {
  const { userId, isAdmin } = ownerScope(req);
  const id = parseId(req.params.id, 'Facility');
  if (!isAdmin && !(await managesGround(pool, id, userId))) throw notFound('Facility not found.');
  res.json(await loadFacility(id));
});

facilitiesRouter.post('/', requireRole('ground_owner'), requireVerifiedEmail, async (req, res) => {
  const { userId } = ownerScope(req);
  const body = facilityBody.parse(req.body);
  const sportIds = await resolveSportIds(body.sportIds);

  const facility = await withTransaction(async (db) => {
    await assertNotDuplicate(db, userId, body.name, body.address, null);
    const details = resolveDetails(body);
    const { rows } = await db.query<{ ground_id: string }>(
      `INSERT INTO grounds (owner_id, ground_name, description, address, city, latitude, longitude,
                            contact_phone, contact_email, operating_status, approval_status, amenities)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11) RETURNING ground_id`,
      [userId, body.name, body.description, body.address, body.city, body.latitude, body.longitude, body.phone, body.email, body.status, details.amenities],
    );
    const id = rows[0]!.ground_id;
    await saveDetails(db, id, details);
    await setFacilitySports(db, id, sportIds);
    return loadFacility(id, db);
  });
  res.status(201).json(facility);
});

facilitiesRouter.put('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Facility');
  const body = facilityBody.parse(req.body);
  const sportIds = await resolveSportIds(body.sportIds);

  const facility = await withTransaction(async (db) => {
    await assertOwnsGround(db, id, userId);
    await assertNotDuplicate(db, userId, body.name, body.address, id);
    await assertCanChangeStatus(db, id, body.status);
    const details = resolveDetails(body, await loadDetails(db, id));
    await db.query(
      `UPDATE grounds SET ground_name = $2, description = $3, address = $4, city = $5, latitude = $6, longitude = $7,
                          contact_phone = $8, contact_email = $9, operating_status = $10, amenities = $11, updated_at = CURRENT_TIMESTAMP,
                          -- Editing a rejected facility sends it back to the admins for another review.
                          approval_reason = CASE WHEN approval_status = 'rejected' THEN NULL ELSE approval_reason END,
                          approval_status = CASE WHEN approval_status = 'rejected' THEN 'pending' ELSE approval_status END
        WHERE ground_id = $1`,
      [id, body.name, body.description, body.address, body.city, body.latitude, body.longitude, body.phone, body.email, body.status, details.amenities],
    );
    await saveDetails(db, id, details);
    await setFacilitySports(db, id, sportIds);
    return loadFacility(id, db);
  });
  res.json(facility);
});

facilitiesRouter.patch('/:id/status', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Facility');
  const { status } = z.object({ status: statusField }).strict().parse(req.body);
  const facility = await withTransaction(async (db) => {
    await assertOwnsGround(db, id, userId);
    await assertCanChangeStatus(db, id, status);
    await db.query('UPDATE grounds SET operating_status = $2, updated_at = CURRENT_TIMESTAMP WHERE ground_id = $1', [id, status]);
    return loadFacility(id, db);
  });
  res.json(facility);
});

facilitiesRouter.delete('/:id', requireRole('ground_owner'), async (req, res) => {
  const { userId } = ownerScope(req);
  const id = parseId(req.params.id, 'Facility');
  await withTransaction(async (db) => {
    await assertOwnsGround(db, id, userId);
    const { rowCount } = await db.query(
      `SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
        WHERE c.ground_id = $1 LIMIT 1`,
      [id],
    );
    if (rowCount) {
      throw conflict('This facility has booking history, so it can’t be deleted. Mark it inactive instead.');
    }
    await db.query('DELETE FROM grounds WHERE ground_id = $1', [id]);
  });
  res.json({ success: true });
});
