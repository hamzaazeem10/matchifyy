import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../auth/middleware.js';
import { COURT_BOOKABLE_SQL, GROUND_VISIBLE_SQL, SLOT_BOOKABLE_SQL } from '../bookings/eligibility.js';
import { ownerSettings, playerRules } from '../bookings/settings.js';
import { pool, type Queryable } from '../db.js';
import { notFound } from '../errors.js';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { aiCall } from '../ai/client.js';
import { limiterStore } from '../rateLimitStore.js';
import { sportSlug } from '../sports.js';
import { hhmm, parseId } from './access.js';
import { parseAmenityQuery } from './amenities.js';
import { loadDetails } from './details.js';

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
  /** Bounding box ("search this area"): all four, or none. */
  min_lat: optionalNumber,
  max_lat: optionalNumber,
  min_lng: optionalNumber,
  max_lng: optionalNumber,
});

/**
 * The public endpoints' version: the same fields, with every geo value range-checked and unknown parameters refused
 * (400 with the field). Internal callers keep using `searchQuery`.
 */
export const publicSearchQuery = searchQuery.strict().superRefine((q, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  const hasLat = q.lat !== undefined;
  const hasLng = q.lng !== undefined;
  if (hasLat !== hasLng) issue(hasLat ? 'lng' : 'lat', 'Send both lat and lng, or neither.');
  if (hasLat && (q.lat! < -90 || q.lat! > 90)) issue('lat', 'Latitude must be between -90 and 90.');
  if (hasLng && (q.lng! < -180 || q.lng! > 180)) issue('lng', 'Longitude must be between -180 and 180.');
  if (q.max_distance_km !== undefined) {
    if (!hasLat || !hasLng) issue('max_distance_km', 'A radius needs a location (lat and lng).');
    if (q.max_distance_km < 1 || q.max_distance_km > config.GEO_MAX_RADIUS_KM) issue('max_distance_km', `Radius must be between 1 and ${config.GEO_MAX_RADIUS_KM} km.`);
  }
  const box = [q.min_lat, q.max_lat, q.min_lng, q.max_lng];
  const given = box.filter((v) => v !== undefined).length;
  if (given > 0 && given < 4) issue('min_lat', 'Send all four of min_lat, max_lat, min_lng and max_lng.');
  if (given === 4) {
    const [minLat, maxLat, minLng, maxLng] = box as number[];
    if (minLat! < -90 || maxLat! > 90) issue('min_lat', 'Latitudes must be between -90 and 90.');
    if (minLng! < -180 || maxLng! > 180) issue('min_lng', 'Longitudes must be between -180 and 180.');
    if (minLat! >= maxLat!) issue('max_lat', 'max_lat must be greater than min_lat.');
    // A box across the 180° line would need two ranges; Matchify serves Pakistan, so it's refused explicitly.
    if (minLng! >= maxLng!) issue('max_lng', 'max_lng must be greater than min_lng (boxes across the 180° meridian aren’t supported).');
    if (maxLat! - minLat! > config.GEO_MAX_BBOX_DEGREES || maxLng! - minLng! > config.GEO_MAX_BBOX_DEGREES) {
      issue('min_lat', `Zoom in: the area searched can be at most ${config.GEO_MAX_BBOX_DEGREES}° on each side.`);
    }
  }
  for (const k of ['page', 'page_size'] as const) {
    const v = q[k];
    if (v !== undefined && (!Number.isInteger(v) || v < 1)) issue(k, `${k} must be a whole number of at least 1.`);
  }
  // A larger page_size is capped at 50 by the route (unchanged behaviour), not refused.
});

/** Public search endpoints: 120 requests a minute per client (shared across instances in production). */
const searchLimiter = rateLimit({
  store: limiterStore('discovery'),
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many searches. Please wait a moment and try again.' });
  },
});

/** The latitude/longitude window a geo search can touch: the bounding box, or a box around the radius. */
function geoWindow(q: z.infer<typeof searchQuery>): [number, number, number, number] | null {
  if (q.min_lat !== undefined && q.max_lat !== undefined && q.min_lng !== undefined && q.max_lng !== undefined) {
    return [q.min_lat, q.max_lat, q.min_lng, q.max_lng];
  }
  if (q.lat !== undefined && q.lng !== undefined && q.max_distance_km !== undefined) {
    const dLat = q.max_distance_km / 111.32;
    const dLng = q.max_distance_km / (111.32 * Math.max(0.01, Math.cos((q.lat * Math.PI) / 180)));
    return [q.lat - dLat, q.lat + dLat, q.lng - dLng, q.lng + dLng];
  }
  return null;
}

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
  // Geo searches prefilter in SQL on the coordinates (uses idx_grounds_location; also drops venues with no
  // coordinates); the exact great-circle distance is then applied below.
  const win = geoWindow(q);
  const { rows } = win
    ? await db.query<SummaryRow>(`${SUMMARY_SELECT} AND g.latitude BETWEEN $1 AND $2 AND g.longitude BETWEEN $3 AND $4`, win)
    : await db.query<SummaryRow>(SUMMARY_SELECT);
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

discoveryRouter.get('/', searchLimiter, async (req, res) => {
  const q = publicSearchQuery.parse(req.query);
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
discoveryRouter.get('/map', searchLimiter, async (req, res) => {
  const q = publicSearchQuery.parse(req.query);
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

/**
 * GET /facilities/nearby?lat=&lng=&radius_km=&limit= — bookable venues near a point, best first. Signed-in players get
 * the AI service's personal ranking when it answers within 4 s; otherwise (or for visitors) a fallback ranking of
 * rating and closeness. `source` says which one was used; the request never fails because the AI service is down.
 */
const nearbyQuery = z
  .object({
    lat: z.coerce.number({ error: 'lat is required.' }).min(-90, 'Latitude must be between -90 and 90.').max(90, 'Latitude must be between -90 and 90.'),
    lng: z.coerce.number({ error: 'lng is required.' }).min(-180, 'Longitude must be between -180 and 180.').max(180, 'Longitude must be between -180 and 180.'),
    radius_km: z.coerce.number().min(1, 'Radius must be at least 1 km.').optional(),
    limit: z.coerce.number().int('limit must be a whole number.').min(1).max(20, 'limit can be at most 20.').optional().default(6),
  })
  .strict()
  .refine((q) => q.radius_km === undefined || q.radius_km <= config.GEO_MAX_RADIUS_KM, { path: ['radius_km'], message: `Radius can be at most ${config.GEO_MAX_RADIUS_KM} km.` });

/** Fallback: rating (weighted by how many reviews back it) and closeness, 60/40. */
export function fallbackRank(list: Summary[], radiusKm: number): Summary[] {
  const score = (f: Summary) => 0.6 * ((f.rating * Math.min(1, f.reviewsCount / 5)) / 5) + 0.4 * (1 - Math.min(1, (f.distanceKm ?? radiusKm) / radiusKm));
  return [...list].sort((a, b) => score(b) - score(a) || (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.name.localeCompare(b.name));
}

discoveryRouter.get('/nearby', searchLimiter, optionalAuth, async (req, res) => {
  const q = nearbyQuery.parse(req.query);
  const radius = q.radius_km ?? 10;
  const candidates = (await findFacilities(searchQuery.parse({ lat: String(q.lat), lng: String(q.lng), max_distance_km: String(radius) }))).filter((f) => f.nextSlot !== undefined);
  const viewer = req.auth;
  if (viewer && candidates.length) {
    const ai = await aiCall<{ recommendations: { ground_id: string }[] }>(
      '/recommend/grounds',
      { user_id: viewer.userId, candidates: candidates.map((f) => ({ ground_id: String(f.id), distance_km: f.distanceKm ?? null })), top_n: q.limit },
      { timeoutMs: 4000 },
    );
    if (ai) {
      const byId = new Map(candidates.map((f) => [String(f.id), f]));
      const ranked = ai.recommendations.map((r) => byId.get(r.ground_id)).filter((f): f is Summary => f !== undefined);
      if (ranked.length) return res.json({ source: 'ai', radiusKm: radius, data: ranked.slice(0, q.limit) });
    }
  }
  res.json({ source: 'fallback', radiusKm: radius, data: fallbackRank(candidates, radius).slice(0, q.limit) });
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

  const [{ rows: details }, { rows: courts }, { rows: reviews }, { rows: hours }, offered] = await Promise.all([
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
    loadDetails(pool, id),
  ]);

  const viewer = req.auth ? { userId: req.auth.userId, role: req.auth.role } : undefined;
  res.json({
    ...toSummary(row),
    ...offered,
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
