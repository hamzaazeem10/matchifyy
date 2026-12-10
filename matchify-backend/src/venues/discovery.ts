import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../auth/middleware.js';
import { COURT_BOOKABLE_SQL, GROUND_VISIBLE_SQL, SLOT_BOOKABLE_SQL } from '../bookings/eligibility.js';
import { ownerSettings, playerRules } from '../bookings/settings.js';
import { pool, type Queryable } from '../db.js';
import { notFound } from '../errors.js';
import { sportSlug } from '../sports.js';
import { hhmm, parseId } from './access.js';
import { parseAmenityQuery } from './amenities.js';

/**
 * What players see. A facility is visible only when an admin has approved it, it is open, its owner's
 * account is active, and it has at least one active court. A slot is shown only when a booking for it
 * would be accepted: available, not started yet (Matchify local time), on an active court, and within
 * the owner's advance-booking window (see OPEN_SLOTS below).
 */
export const discoveryRouter = Router();

const DEFAULT_PAGE_SIZE = 9;

/** Same rule as the web app's parseLocation: "F-7, Islamabad" -> area "F-7", region "Islamabad". */
export function parseLocation(city: string): { area: string; region: string } {
  const parts = city.split(',').map((p) => p.trim()).filter(Boolean);
  return { area: parts[0] ?? city, region: parts.length > 1 ? parts[parts.length - 1]! : (parts[0] ?? city) };
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

interface SummaryRow {
  ground_id: string;
  owner_id: string;
  ground_name: string;
  address: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  rating: number;
  total_reviews: number;
  sports: { sport_name: string }[];
  amenities: string[];
  courts_count: number;
  starting_price: number;
  open_today: number;
  next_slot: { slot_date: string; start_time: string; end_time: string; court_name: string } | null;
}

/*
 * Which venues, courts and slots are shown comes from the booking system's own rules (bookings/eligibility.ts): the
 * same conditions POST /api/bookings and create_booking() check, including the owner's advance-booking window and the
 * venue's and court's active flags. So Discover never advertises a slot a booking would be refused for.
 * OPEN_SLOTS expects the venue as g; it brings in its courts (c), slots (s) and the owner's booking settings (obs).
 */
const OPEN_SLOTS = `slots s JOIN courts c ON c.court_id = s.court_id LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
  WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL} AND ${SLOT_BOOKABLE_SQL}`;

const SUMMARY_SELECT = `
  SELECT g.ground_id, g.owner_id, g.ground_name, g.address, g.city, g.latitude, g.longitude, g.rating, g.total_reviews, g.amenities,
         coalesce((SELECT json_agg(DISTINCT jsonb_build_object('sport_name', sp.sport_name))
                     FROM courts c JOIN sports sp ON sp.sport_id = c.sport_id
                    WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL}), '[]'::json) AS sports,
         (SELECT count(*)::int FROM courts c WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL}) AS courts_count,
         (SELECT min(c.price_per_hour) FROM courts c WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL}) AS starting_price,
         (SELECT count(*)::int FROM ${OPEN_SLOTS} AND s.slot_date = app_now()::date) AS open_today,
         (SELECT json_build_object('slot_date', s.slot_date, 'start_time', s.start_time, 'end_time', s.end_time, 'court_name', c.court_name)
            FROM ${OPEN_SLOTS}
           ORDER BY s.slot_date, s.start_time LIMIT 1) AS next_slot
  FROM grounds g
  WHERE ${GROUND_VISIBLE_SQL}
    AND EXISTS (SELECT 1 FROM courts c WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL})`;

function toSummary(row: SummaryRow, origin?: { lat: number; lng: number }) {
  const { area, region } = parseLocation(row.city);
  const sports = row.sports
    .map((s) => ({ id: sportSlug(s.sport_name), name: s.sport_name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    id: row.ground_id,
    name: row.ground_name,
    address: row.address,
    area,
    region,
    rating: Number(row.rating),
    reviewsCount: row.total_reviews,
    sports,
    amenities: row.amenities ?? [],
    courtsCount: row.courts_count,
    startingPricePerHour: Number(row.starting_price),
    openSlotsToday: row.open_today,
    ...(row.next_slot
      ? {
          nextSlot: {
            date: row.next_slot.slot_date,
            startTime: hhmm(row.next_slot.start_time),
            endTime: hhmm(row.next_slot.end_time),
            courtName: row.next_slot.court_name,
          },
        }
      : {}),
    ...(row.latitude !== null && row.longitude !== null ? { latitude: Number(row.latitude), longitude: Number(row.longitude) } : {}),
    ...(origin && row.latitude !== null && row.longitude !== null
      ? { distanceKm: haversineKm(origin, { lat: Number(row.latitude), lng: Number(row.longitude) }) }
      : {}),
  };
}

export type Summary = ReturnType<typeof toSummary>;

const optionalNumber = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
  .refine((v) => v === undefined || Number.isFinite(v), 'Must be a number.');

export const searchQuery = z.object({
  search: z.string().max(100).optional(),
  sport_id: z.string().max(50).optional(),
  region: z.string().max(100).optional(),
  max_price: optionalNumber,
  min_rating: optionalNumber,
  has_open_slots: z.enum(['true', 'false']).optional(),
  max_distance_km: optionalNumber,
  /** Comma-separated amenity names; a venue must offer all of them. */
  amenities: z.string().max(300).optional(),
  sort: z.enum(['recommended', 'rating', 'price_asc', 'price_desc', 'distance']).optional().default('recommended'),
  lat: optionalNumber,
  lng: optionalNumber,
  page: optionalNumber,
  page_size: optionalNumber,
});

function sortSummaries(list: Summary[], sort: string, hasOrigin: boolean): Summary[] {
  const byName = (a: Summary, b: Summary) => a.name.localeCompare(b.name);
  const copy = [...list];
  switch (sort === 'distance' && !hasOrigin ? 'recommended' : sort) {
    case 'rating':
      return copy.sort((a, b) => b.rating - a.rating || b.reviewsCount - a.reviewsCount || byName(a, b));
    case 'price_asc':
      return copy.sort((a, b) => a.startingPricePerHour - b.startingPricePerHour || byName(a, b));
    case 'price_desc':
      return copy.sort((a, b) => b.startingPricePerHour - a.startingPricePerHour || byName(a, b));
    case 'distance':
      return copy.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || byName(a, b));
    default: {
      // Same as the web app: rating weighted by how many reviews back it up.
      const score = (f: Summary) => f.rating * Math.log10(f.reviewsCount + 10);
      return copy.sort((a, b) => score(b) - score(a) || byName(a, b));
    }
  }
}

/**
 * Filtering and sorting run in the API after one query over visible facilities, which keeps the
 * rules identical to the web app's. At city scale (hundreds of venues) this is fast; a much larger
 * catalogue would move the filters into SQL.
 */
export async function findFacilities(q: z.infer<typeof searchQuery>, db: Queryable = pool): Promise<Summary[]> {
  const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined;
  const { rows } = await db.query<SummaryRow>(SUMMARY_SELECT);
  const needle = q.search?.trim().toLowerCase();
  const wanted = parseAmenityQuery(q.amenities);

  const matching = rows
    .map((r) => toSummary(r, origin))
    .filter((f) => !q.sport_id || q.sport_id === 'all' || f.sports.some((s) => s.id === q.sport_id))
    .filter((f) => !q.region || q.region === 'all' || f.region.toLowerCase() === q.region.toLowerCase())
    .filter((f) => q.max_price === undefined || f.startingPricePerHour <= q.max_price)
    .filter((f) => q.min_rating === undefined || f.rating >= q.min_rating)
    .filter((f) => q.has_open_slots !== 'true' || f.nextSlot !== undefined)
    .filter((f) => q.max_distance_km === undefined || (f.distanceKm !== undefined && f.distanceKm <= q.max_distance_km))
    .filter((f) => wanted.every((a) => f.amenities.includes(a)))
    .filter((f) => !needle || [f.name, f.address, f.area, f.region, ...f.sports.map((s) => s.name)].join(' ').toLowerCase().includes(needle));

  return sortSummaries(matching, q.sort, !!origin);
}

discoveryRouter.get('/', async (req, res) => {
  const q = searchQuery.parse(req.query);
  const sorted = await findFacilities(q);
  const pageSize = Math.min(Math.max(1, Math.floor(q.page_size ?? DEFAULT_PAGE_SIZE)), 50);
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(q.page ?? 1)), totalPages);
  res.json({ data: sorted.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages });
});

/**
 * GET /facilities/map — every facility matching the same filters as the list (not just one page), as map pins.
 * Facilities whose owner hasn't placed them on the map are counted in `withoutLocation`.
 */
discoveryRouter.get('/map', async (req, res) => {
  const q = searchQuery.parse(req.query);
  const all = await findFacilities(q);
  const placed = all.filter((f) => f.latitude !== undefined && f.longitude !== undefined).slice(0, 500);
  res.json({
    pins: placed.map((f) => ({
      id: f.id,
      name: f.name,
      area: f.area,
      region: f.region,
      lat: f.latitude!,
      lng: f.longitude!,
      sports: f.sports.map((s) => s.name),
      startingPricePerHour: f.startingPricePerHour,
      rating: f.rating,
      reviewsCount: f.reviewsCount,
      ...(f.distanceKm !== undefined ? { distanceKm: f.distanceKm } : {}),
      ...(f.nextSlot ? { nextSlot: f.nextSlot } : {}),
    })),
    withoutLocation: all.length - all.filter((f) => f.latitude !== undefined && f.longitude !== undefined).length,
  });
});

/*
 * Matchify stores no opening hours for a facility, only slots. So the venue page's hours line (still sent as
 * `openingHours`, for the web app) describes the slots the owner has set up for the coming week, on active courts,
 * booked or not: "Slot times this week: 4:00 PM – 10:00 PM". It says nothing about when the venue is open or what is
 * free; open slots come from GET /:id/availability.
 */
function slotTimesText(earliest: string | null, latest: string | null): string {
  if (!earliest || !latest) return 'No slot times set for this week yet';
  const fmt = (t: string) => {
    const [h = 0, m = 0] = t.split(':').map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  return `Slot times this week: ${fmt(earliest)} – ${fmt(latest)}`;
}


async function reviewEligibility(viewer: { userId: string; role: string } | undefined, groundId: string, ownerId: string) {
  if (!viewer) return { allowed: false, reason: 'Sign in to review this facility.' };
  if (viewer.role !== 'player' && viewer.role !== 'team_captain') return { allowed: false };
  if (viewer.userId === ownerId) return { allowed: false };
  const { rows } = await pool.query<{ reviewed: boolean; played: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM ground_reviews WHERE ground_id = $1 AND user_id = $2) AS reviewed,
            EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
                     WHERE c.ground_id = $1 AND b.user_id = $2 AND b.booking_status = 'Completed') AS played`,
    [groundId, viewer.userId],
  );
  if (rows[0]!.reviewed) return { allowed: false, reason: 'You’ve already reviewed this facility.' };
  return rows[0]!.played ? { allowed: true } : { allowed: false, reason: 'You can review a facility after you’ve played there.' };
}

discoveryRouter.get('/:id', optionalAuth, async (req, res) => {
  const id = parseId(req.params.id, 'Facility');
  const { rows } = await pool.query<SummaryRow>(`${SUMMARY_SELECT} AND g.ground_id = $1`, [id]);
  const row = rows[0];
  if (!row) throw notFound('Facility not found. It may no longer be available.');

  const [{ rows: details }, { rows: courts }, { rows: reviews }, { rows: hours }] = await Promise.all([
    pool.query<{ description: string | null; contact_phone: string | null }>(
      'SELECT description, contact_phone FROM grounds WHERE ground_id = $1',
      [id],
    ),
    pool.query<{ court_id: string; court_name: string; sport_name: string; court_type: string | null; is_indoor: boolean; capacity: number | null; price_per_hour: number; description: string | null }>(
      `SELECT c.court_id, c.court_name, sp.sport_name, c.court_type, c.is_indoor, c.capacity, c.price_per_hour, c.description
         FROM courts c JOIN sports sp ON sp.sport_id = c.sport_id
        WHERE c.ground_id = $1 AND ${COURT_BOOKABLE_SQL} ORDER BY c.court_name`,
      [id],
    ),
    pool.query<{ ground_review_id: string; first_name: string; last_name: string | null; rating: number; review_text: string | null; created_at: Date }>(
      `SELECT r.ground_review_id, u.first_name, u.last_name, r.rating, r.review_text, r.created_at
         FROM ground_reviews r JOIN users u ON u.user_id = r.user_id
        WHERE r.ground_id = $1 ORDER BY r.created_at DESC LIMIT 10`,
      [id],
    ),
    pool.query<{ earliest: string | null; latest: string | null }>(
      `SELECT min(s.start_time)::text AS earliest, max(s.end_time)::text AS latest
         FROM slots s JOIN courts c ON c.court_id = s.court_id
        WHERE c.ground_id = $1 AND ${COURT_BOOKABLE_SQL} AND s.slot_date BETWEEN app_now()::date AND app_now()::date + 6`,
      [id],
    ),
  ]);

  const viewer = req.auth ? { userId: req.auth.userId, role: req.auth.role } : undefined;
  res.json({
    ...toSummary(row),
    description: details[0]?.description ?? '',
    phone: details[0]?.contact_phone ?? '',
    ...(row.latitude !== null ? { latitude: Number(row.latitude) } : {}),
    ...(row.longitude !== null ? { longitude: Number(row.longitude) } : {}),
    openingHours: slotTimesText(hours[0]?.earliest ?? null, hours[0]?.latest ?? null),
    rules: playerRules(await ownerSettings(row.owner_id)),
    canReview: await reviewEligibility(viewer, id, row.owner_id),
    courts: courts.map((c) => ({
      id: c.court_id,
      name: c.court_name,
      sport: { id: sportSlug(c.sport_name), name: c.sport_name },
      ...(c.court_type ? { surface: c.court_type } : {}),
      isIndoor: c.is_indoor,
      ...(c.capacity !== null ? { capacity: c.capacity } : {}),
      pricePerHour: Number(c.price_per_hour),
      ...(c.description ? { description: c.description } : {}),
    })),
    reviews: reviews.map((r) => ({
      id: r.ground_review_id,
      // First name and initial only, so reviewers aren't fully identified to the public.
      playerName: r.last_name ? `${r.first_name} ${r.last_name.charAt(0)}.` : r.first_name,
      rating: r.rating,
      comment: r.review_text ?? '',
      createdAt: r.created_at.toISOString(),
    })),
  });
});

discoveryRouter.get('/:id/availability', async (req, res) => {
  const id = parseId(req.params.id, 'Facility');
  const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.') }).parse(req.query);

  const { rowCount } = await pool.query(`${SUMMARY_SELECT} AND g.ground_id = $1`, [id]);
  if (!rowCount) return res.json([]);

  const { rows } = await pool.query<{ court_id: string; slots: { slot_id: string; start_time: string; end_time: string; price: number }[] }>(
    `SELECT c.court_id,
            coalesce((SELECT json_agg(json_build_object('slot_id', s.slot_id::text, 'start_time', s.start_time, 'end_time', s.end_time, 'price', s.price)
                                 ORDER BY s.start_time)
                        FROM slots s WHERE s.court_id = c.court_id AND s.slot_date = $2 AND ${SLOT_BOOKABLE_SQL}), '[]'::json) AS slots
       FROM courts c JOIN grounds g ON g.ground_id = c.ground_id LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
      WHERE c.ground_id = $1 AND ${COURT_BOOKABLE_SQL}
      ORDER BY c.court_name`,
    [id, date],
  );
  res.json(
    rows.map((r) => ({
      courtId: r.court_id,
      slots: r.slots.map((s) => ({ id: s.slot_id, startTime: hhmm(s.start_time), endTime: hhmm(s.end_time), price: Number(s.price) })),
    })),
  );
});
