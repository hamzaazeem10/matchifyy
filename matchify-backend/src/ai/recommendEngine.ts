/*
 * Ground recommendations (proposal 6.14, "AI Ground Recommendation"): which registered Matchify venues suit this player.
 *
 * 1. Hard filters (what the player asked for) reuse Discover's own search (venues/discovery.ts findFacilities): sport,
 *    city, budget, minimum rating, required amenities, radius. Only venues players can see and book are candidates.
 * 2. Signals for all candidates at once: open slots in the coming days (the booking system's own rules,
 *    bookings/eligibility.ts), indoor/outdoor courts, bookings in the last 30 days, and "players who play where you
 *    play also book here" (the AI service's collaborative score when it is running, else a co-booking count in SQL).
 *    The player's side comes from habitsOf (profile sports, last 120 days of bookings, usual price, usual area).
 * 3. A weighted score. A signal the player gave nothing for (no location, no budget, no history, no indoor/outdoor
 *    preference) is left out and the other weights are scaled up. Where a venue lacks the data (no reviews, not on the
 *    map, no price) it gets a cautious middle value for ranking, so missing data neither wins nor hides a venue.
 * 4. Every reason shown is produced from the same numbers, with the number in it, and only from data the venue has:
 *    a cautious middle value never becomes a reason.
 *
 * Discovered places (OpenStreetMap / Wikidata, facilities/) are never candidates: they can't be booked. Near the
 * player they are listed separately (see nearbyUnlisted), clearly as places on the map.
 */
import { z } from 'zod';
import { BOOKING_ELIGIBLE_SQL, ELIGIBLE_FROM } from '../bookings/eligibility.js';
import { pool, type Queryable } from '../db.js';
import { badRequest } from '../errors.js';
import { listSports } from '../sports.js';
import { AMENITIES, type Amenity } from '../venues/amenities.js';
import { findFacilities, searchQuery, type Summary } from '../venues/discovery.js';
import { areaById } from './areas.js';
import { aiCall } from './client.js';
import { habitsOf, km, type Habits } from './suggestions.js';

// ------------------------------------------------------------------ input
export const TIMES = { morning: [6, 12], afternoon: [12, 17], evening: [17, 21], night: [21, 24] } as const;
export type TimeOfDay = keyof typeof TIMES;

const num = (min: number, max: number, label: string) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : Number(v)))
    .refine((v) => v === undefined || (Number.isFinite(v) && v >= min && v <= max), `${label} must be between ${min} and ${max}.`);

const amenityByLower = new Map(AMENITIES.map((a) => [a.toLowerCase(), a]));

export const recommendQuery = z
  .object({
    sport: z.string().max(50).optional().transform((v) => (v && v !== 'all' ? v : undefined)),
    city: z.enum(['Islamabad', 'Rawalpindi', 'all']).optional().transform((v) => (v === 'all' ? undefined : v)),
    area: z.string().max(80).optional().transform((v) => v || undefined),
    lat: num(-90, 90, 'Latitude'),
    lng: num(-180, 180, 'Longitude'),
    radius_km: num(1, 50, 'Radius'),
    max_price: num(0, 100_000, 'Budget'),
    min_rating: num(0, 5, 'Minimum rating'),
    amenities: z
      .string()
      .max(300)
      .optional()
      .transform((v, ctx) => {
        const list = (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
        const known: Amenity[] = [];
        for (const a of list) {
          const hit = amenityByLower.get(a.toLowerCase());
          if (!hit) ctx.addIssue({ code: 'custom', message: `Unknown amenity: ${a.slice(0, 40)}.` });
          else if (!known.includes(hit)) known.push(hit);
        }
        return known;
      }),
    indoor: z.enum(['indoor', 'outdoor', 'any']).optional().transform((v) => (v === 'any' ? undefined : v)),
    time: z.enum(['morning', 'afternoon', 'evening', 'night', 'any']).optional().transform((v) => (v === 'any' ? undefined : v)),
    days: num(1, 14, 'Days').transform((v) => v ?? 7),
    include_full: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
    page: num(1, 1000, 'Page').transform((v) => Math.floor(v ?? 1)),
    page_size: num(1, 20, 'Page size').transform((v) => Math.floor(v ?? 6)),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), { message: 'Send both latitude and longitude, or neither.', path: ['lat'] });

export type RecommendQuery = z.infer<typeof recommendQuery>;

// ------------------------------------------------------------------ scoring (pure)
/** Base weights; signals without data are dropped and the rest scaled to add up to 1. */
export const WEIGHTS = { sport: 0.2, distance: 0.2, availability: 0.15, history: 0.13, rating: 0.12, price: 0.1, indoor: 0.05, popularity: 0.05 } as const;
export type Signal = keyof typeof WEIGHTS;
const PERSONAL: Signal[] = ['sport', 'distance', 'price', 'history', 'indoor'];

export interface VenueSignals {
  openSlots: number;
  openInTime: number | null;
  hasIndoor: boolean | null;
  hasOutdoor: boolean | null;
  recentBookings: number;
  /** Other players who play where this player plays and also booked here (null: no history to compare). */
  coPlayers: number | null;
  /** The AI service's collaborative similarity (0..1), when it answered. */
  aiSimilarity: number | null;
}

export interface PlayerContext {
  /** Sports to favour: the one asked for, else the player's own (profile + bookings). */
  sports: string[];
  sportSource: 'asked' | 'profile' | null;
  origin: { lat: number; lng: number } | null;
  originLabel: string | null;
  budget: number | null;
  usualPrice: number | null;
  amenities: Amenity[];
  indoor: 'indoor' | 'outdoor' | null;
  time: TimeOfDay | null;
  days: number;
  /** Venues the player has played at (ids), most used first, with name and coordinates for "similar to". */
  played: { id: string; name: string; sports: string[]; price: number; lat: number | null; lng: number | null }[];
}

export interface Explanation {
  code: 'nearby' | 'sport' | 'budget' | 'usual_price' | 'rating' | 'amenities' | 'slots' | 'indoor' | 'outdoor' | 'played_here' | 'similar_players' | 'similar_venue' | 'popular';
  text: string;
}

export interface Scored {
  facility: Summary;
  score: number;
  /** 0-100 when at least one personal signal applied; otherwise null (nothing personal to match against). */
  matchScore: number | null;
  signals: Partial<Record<Signal, number>>;
  explanations: Explanation[];
  openSlots: number;
  openSlotsInTime: number | null;
  distanceKm: number | null;
}

const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-PK')}`;
const listWords = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const lower = (s: string) => s.toLowerCase();

/** Rating pulled towards 3.5 as if from 5 reviews, so one 5-star review doesn't beat fifty 4.6s. Unrated: exactly 3.5. */
export function bayesRating(rating: number, reviews: number): number {
  const n = reviews > 0 && Number.isFinite(rating) && rating > 0 ? reviews : 0;
  return ((n ? rating * n : 0) + 3.5 * 5) / (n + 5);
}

/** Neutral value for a venue that lacks the data a player's preference needs (ranking only, never a reason). */
const UNKNOWN = 0.5;

export function scoreVenue(f: Summary, s: VenueSignals, p: PlayerContext): Scored {
  const signals: Partial<Record<Signal, number>> = {};
  const why: Explanation[] = [];
  const venueSports = f.sports.map((x) => lower(x.name));

  // sport
  if (p.sports.length) {
    const hit = f.sports.find((x) => p.sports.some((ps) => lower(ps) === lower(x.name)));
    signals.sport = hit ? 1 : 0;
    if (hit) why.push({ code: 'sport', text: p.sportSource === 'asked' ? `Has ${hit.name}, the sport you chose` : `Has ${hit.name}, a sport you play` });
  }

  // distance (only with a location on both sides)
  const d = p.origin && f.latitude !== undefined && f.longitude !== undefined ? km(p.origin, { lat: f.latitude, lng: f.longitude }) : null;
  if (p.origin) {
    // A venue the owner hasn't put on the map can't be called near; it ranks below the ones that can.
    signals.distance = d === null ? 0.2 : d <= 2 ? 1 : Math.max(0, 1 - (d - 2) / 18);
    if (d !== null && d <= 5) why.push({ code: 'nearby', text: `${d < 1 ? 'Under 1 km' : `${d} km`} from ${p.originLabel ?? 'your location'}` });
  }

  // availability (open, bookable slots in the coming days; in the chosen time of day if there is one)
  const inWindow = p.time ? (s.openInTime ?? 0) : s.openSlots;
  signals.availability = Math.min(1, inWindow / 6);
  if (inWindow > 0) {
    const when = p.days === 1 ? 'today and tomorrow' : `in the next ${p.days} days`;
    why.push({ code: 'slots', text: `${inWindow} open ${p.time ? `${p.time} ` : ''}${inWindow === 1 ? 'slot' : 'slots'} ${when}` });
  }

  // rating (an unrated venue sits at the prior, below well-rated ones and above poorly rated ones)
  signals.rating = Math.max(0, Math.min(1, (bayesRating(f.rating, f.reviewsCount) - 2.5) / 2.5));
  if (f.reviewsCount >= 3 && f.rating >= 4.2) why.push({ code: 'rating', text: `Rated ${f.rating.toFixed(1)} from ${f.reviewsCount} reviews` });

  // price
  const price = f.startingPricePerHour > 0 ? f.startingPricePerHour : null;
  if (p.budget) {
    if (price === null) signals.price = UNKNOWN;
    else {
      signals.price = Math.max(0, 1 - 0.5 * (price / p.budget)); // within budget (a hard filter); cheaper fits better
      why.push({ code: 'budget', text: `From ${pkr(price)}/hr, within your ${pkr(p.budget)} budget` });
    }
  } else if (p.usualPrice) {
    if (price === null) signals.price = UNKNOWN;
    else {
      const gap = Math.abs(price - p.usualPrice) / p.usualPrice;
      signals.price = Math.max(0, 1 - gap);
      if (gap <= 0.2) why.push({ code: 'usual_price', text: `From ${pkr(price)}/hr, close to what you usually pay` });
    }
  }

  // amenities (a hard filter: every venue here has them)
  if (p.amenities.length && p.amenities.every((a) => f.amenities.includes(a))) {
    why.push({ code: 'amenities', text: `Has ${listWords(p.amenities.map(lower))}` });
  }

  // indoor / outdoor preference (only when the venue's courts say)
  if (p.indoor) {
    const has = p.indoor === 'indoor' ? s.hasIndoor : s.hasOutdoor;
    signals.indoor = has === null ? UNKNOWN : has ? 1 : 0;
    if (has) why.push({ code: p.indoor, text: p.indoor === 'indoor' ? 'Has indoor courts, as you prefer' : 'Has outdoor courts, as you prefer' });
  }

  // history: played here, players like you, similar to a venue you played at
  if (p.played.length) {
    const playedHere = p.played.some((x) => x.id === f.id);
    const co = s.aiSimilarity !== null ? s.aiSimilarity : s.coPlayers !== null && s.coPlayers >= 2 ? Math.min(1, s.coPlayers / 4) : 0;
    const similar = playedHere
      ? null
      : p.played.find(
          (x) =>
            x.sports.some((sp) => venueSports.includes(lower(sp))) &&
            (!price || !x.price || Math.abs(price - x.price) / x.price <= 0.25) &&
            x.lat !== null && x.lng !== null && f.latitude !== undefined && f.longitude !== undefined &&
            km({ lat: x.lat, lng: x.lng }, { lat: f.latitude, lng: f.longitude }) <= 5,
        );
    signals.history = Math.max(co, similar ? 0.7 : 0, playedHere ? 0.5 : 0);
    if (playedHere) why.push({ code: 'played_here', text: 'You’ve played here before' });
    if (co >= 0.3 && !playedHere) why.push({ code: 'similar_players', text: 'Players who play where you play also book here' });
    if (similar) why.push({ code: 'similar_venue', text: `Similar to ${similar.name}, where you’ve played` });
  }

  // popularity (bookings in the last 30 days; counts only, nobody named)
  signals.popularity = Math.min(1, Math.log1p(s.recentBookings) / Math.log1p(20));
  if (s.recentBookings >= 5) why.push({ code: 'popular', text: `${s.recentBookings} bookings in the last 30 days` });

  const used = Object.keys(signals) as Signal[];
  const total = used.reduce((t, k) => t + WEIGHTS[k], 0);
  const score = total ? used.reduce((t, k) => t + WEIGHTS[k] * signals[k]!, 0) / total : 0;
  // Ordered by what matters most to a player deciding: fit first, then practicalities.
  const order: Explanation['code'][] = ['sport', 'nearby', 'slots', 'amenities', 'budget', 'usual_price', 'indoor', 'outdoor', 'similar_players', 'similar_venue', 'played_here', 'rating', 'popular'];
  why.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
  return {
    facility: f,
    score: Math.round(score * 1000) / 1000,
    // A "match" needs something personal to match against (sport, location, budget or usual price, history,
    // indoor/outdoor); without any, the order is only availability, rating and popularity.
    matchScore: used.some((k) => PERSONAL.includes(k)) ? Math.round(score * 100) : null,
    signals,
    explanations: why,
    openSlots: s.openSlots,
    openSlotsInTime: p.time ? (s.openInTime ?? 0) : null,
    distanceKm: d,
  };
}

export function rankScored(list: Scored[]): Scored[] {
  return [...list].sort(
    (a, b) =>
      b.score - a.score ||
      (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
      b.facility.reviewsCount - a.facility.reviewsCount ||
      a.facility.name.localeCompare(b.facility.name),
  );
}

// ------------------------------------------------------------------ data
const EMPTY: VenueSignals = { openSlots: 0, openInTime: null, hasIndoor: null, hasOutdoor: null, recentBookings: 0, coPlayers: null, aiSimilarity: null };

async function signalsFor(
  ids: string[],
  userId: string,
  playedIds: string[],
  sportDbId: number | null,
  q: RecommendQuery,
  db: Queryable,
): Promise<Map<string, VenueSignals>> {
  const out = new Map(ids.map((id) => [id, { ...EMPTY }]));
  if (!ids.length) return out;
  const [from, to] = q.time ? TIMES[q.time] : [0, 24];
  const [open, courts, recent, co] = await Promise.all([
    // Open slots: exactly the ones a booking would be accepted for (bookings/eligibility.ts).
    db.query<{ ground_id: string; open: number; in_time: number }>(
      `SELECT g.ground_id::text AS ground_id, count(*)::int AS open,
              count(*) FILTER (WHERE extract(hour FROM s.start_time) >= $4 AND extract(hour FROM s.start_time) < $5)::int AS in_time
         ${ELIGIBLE_FROM}
        WHERE ${BOOKING_ELIGIBLE_SQL} AND g.ground_id = ANY($1::bigint[]) AND s.slot_date <= app_now()::date + $2::int
          AND ($3::smallint IS NULL OR c.sport_id = $3::smallint)
        GROUP BY g.ground_id`,
      [ids, q.days, sportDbId, from, to],
    ),
    db.query<{ ground_id: string; has_indoor: boolean | null; has_outdoor: boolean | null }>(
      `SELECT c.ground_id::text AS ground_id, bool_or(c.is_indoor) AS has_indoor, bool_or(NOT c.is_indoor) AS has_outdoor
         FROM courts c
        WHERE c.ground_id = ANY($1::bigint[]) AND c.court_status = 'active' AND c.is_active AND ($2::smallint IS NULL OR c.sport_id = $2::smallint)
        GROUP BY c.ground_id`,
      [ids, sportDbId],
    ),
    db.query<{ ground_id: string; n: number }>(
      `SELECT c.ground_id::text AS ground_id, count(*)::int AS n
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
        WHERE c.ground_id = ANY($1::bigint[]) AND b.booking_status IN ('Confirmed', 'Completed')
          AND s.slot_date BETWEEN app_now()::date - 30 AND app_now()::date
        GROUP BY c.ground_id`,
      [ids],
    ),
    // Co-booking: distinct other players who booked one of this player's venues and also this one (counts only).
    playedIds.length
      ? db.query<{ ground_id: string; n: number }>(
          `WITH peers AS (
             SELECT DISTINCT b.user_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
              WHERE c.ground_id = ANY($2::bigint[]) AND b.user_id <> $1 AND b.booking_status NOT IN ('Cancelled', 'Rejected')
                AND s.slot_date >= app_now()::date - 365)
           SELECT c.ground_id::text AS ground_id, count(DISTINCT b.user_id)::int AS n
             FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
            WHERE b.user_id IN (SELECT user_id FROM peers) AND c.ground_id = ANY($3::bigint[]) AND NOT (c.ground_id = ANY($2::bigint[]))
              AND b.booking_status NOT IN ('Cancelled', 'Rejected') AND s.slot_date >= app_now()::date - 365
            GROUP BY c.ground_id`,
          [userId, playedIds, ids],
        )
      : Promise.resolve({ rows: [] as { ground_id: string; n: number }[] }),
  ]);
  for (const r of open.rows) Object.assign(out.get(r.ground_id) ?? {}, { openSlots: r.open, openInTime: q.time ? r.in_time : null });
  for (const r of courts.rows) Object.assign(out.get(r.ground_id) ?? {}, { hasIndoor: r.has_indoor, hasOutdoor: r.has_outdoor });
  for (const r of recent.rows) Object.assign(out.get(r.ground_id) ?? {}, { recentBookings: r.n });
  if (playedIds.length) for (const v of out.values()) v.coPlayers = 0;
  for (const r of co.rows) Object.assign(out.get(r.ground_id) ?? {}, { coPlayers: r.n });
  return out;
}

/** The AI service's collaborative part ("players who book A also book B"), when it is running and knows the venues. */
async function aiSimilarities(userId: string, candidates: Summary[]): Promise<Map<string, number>> {
  const ai = await aiCall<{ recommendations: { ground_id: string; cf?: number }[] }>('/recommend/grounds', {
    user_id: userId,
    candidates: candidates.slice(0, 500).map((f) => ({ ground_id: String(f.id), distance_km: f.distanceKm ?? null })),
    top_n: 20,
  });
  const out = new Map<string, number>();
  for (const r of ai?.recommendations ?? []) if (typeof r.cf === 'number' && Number.isFinite(r.cf)) out.set(r.ground_id, Math.max(0, Math.min(1, r.cf)));
  return out;
}

export interface RecommendLocation {
  lat: number;
  lng: number;
  label: string;
  source: 'device' | 'area' | 'usual';
  areaId?: string;
}

export interface RecommendResult {
  data: Scored[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  location: RecommendLocation | null;
  preferences: { sports: string[]; sportSource: PlayerContext['sportSource']; usualPricePerHour: number | null; hasHistory: boolean };
  /** Venues that passed the filters but had no open slot in the window (left out unless include_full). */
  fullyBooked: number;
}

/** Where to measure distance from: the device, else the picked area, else the player's usual area. */
export function resolveLocation(q: RecommendQuery, habits: Pick<Habits, 'home'>): RecommendLocation | null {
  if (q.lat !== undefined && q.lng !== undefined) return { lat: q.lat, lng: q.lng, label: 'your location', source: 'device' };
  if (q.area) {
    const a = areaById(q.area);
    if (!a) throw badRequest('Choose an area from the list.', { area: 'Unknown area.' });
    return { lat: a.lat, lng: a.lng, label: a.name, source: 'area', areaId: a.id };
  }
  if (habits.home) return { ...habits.home, label: 'where you usually play', source: 'usual' };
  return null;
}

export async function recommendVenues(userId: string, q: RecommendQuery, db: Queryable = pool): Promise<RecommendResult> {
  const sports = await listSports(db);
  const asked = q.sport ? sports.find((s) => s.id === q.sport) : undefined;
  if (q.sport && !asked) throw badRequest('Choose a sport from the list.', { sport: 'Unknown sport.' });

  const habits = await habitsOf(userId, db);
  const location = resolveLocation(q, habits);

  const candidatesAll = await findFacilities(
    searchQuery.parse({
      ...(asked ? { sport_id: asked.id } : {}),
      ...(q.city ? { region: q.city } : {}),
      ...(q.max_price !== undefined ? { max_price: String(q.max_price) } : {}),
      ...(q.min_rating !== undefined ? { min_rating: String(q.min_rating) } : {}),
      ...(q.amenities.length ? { amenities: q.amenities.join(',') } : {}),
      ...(location ? { lat: String(location.lat), lng: String(location.lng) } : {}),
      ...(location && q.radius_km !== undefined ? { max_distance_km: String(q.radius_km) } : {}),
    }),
    db,
  );

  // The player's own history, with the details "similar to a venue you played at" needs (their own data only).
  const playedIds = habits.grounds.map((g) => g.groundId);
  const { rows: playedRows } = playedIds.length
    ? await db.query<{ id: string; name: string; sports: string[]; price: number | null; lat: number | null; lng: number | null }>(
        `SELECT g.ground_id::text AS id, g.ground_name AS name, g.latitude::float AS lat, g.longitude::float AS lng,
                coalesce(array_agg(DISTINCT sp.sport_name) FILTER (WHERE sp.sport_name IS NOT NULL), '{}') AS sports,
                min(c.price_per_hour)::float AS price
           FROM grounds g LEFT JOIN courts c ON c.ground_id = g.ground_id LEFT JOIN sports sp ON sp.sport_id = c.sport_id
          WHERE g.ground_id = ANY($1::bigint[]) GROUP BY g.ground_id`,
        [playedIds],
      )
    : { rows: [] };
  const played = playedIds.flatMap((id) => {
    const r = playedRows.find((x) => x.id === id);
    return r ? [{ id, name: r.name, sports: r.sports, price: r.price ?? 0, lat: r.lat, lng: r.lng }] : [];
  });

  const ids = candidatesAll.map((f) => String(f.id));
  const [signals, ai] = await Promise.all([
    signalsFor(ids, userId, playedIds, asked?.dbId ?? null, q, db),
    played.length ? aiSimilarities(userId, candidatesAll) : Promise.resolve(new Map<string, number>()),
  ]);

  const ctx: PlayerContext = {
    sports: asked ? [asked.name] : habits.sports,
    sportSource: asked ? 'asked' : habits.sports.length ? 'profile' : null,
    origin: location ? { lat: location.lat, lng: location.lng } : null,
    originLabel: location?.label ?? null,
    budget: q.max_price ?? null,
    usualPrice: habits.typicalHourly,
    amenities: q.amenities,
    indoor: q.indoor ?? null,
    time: q.time ?? null,
    days: q.days,
    played,
  };

  const scored = candidatesAll.map((f) => {
    const s = signals.get(String(f.id)) ?? { ...EMPTY };
    const sim = ai.get(String(f.id));
    return scoreVenue(f, { ...s, aiSimilarity: sim ?? null }, ctx);
  });
  const bookable = scored.filter((x) => (q.time ? (x.openSlotsInTime ?? 0) : x.openSlots) > 0);
  const kept = q.include_full ? scored : bookable;
  const ranked = rankScored(kept);

  const total = ranked.length;
  const totalPages = Math.max(1, Math.ceil(total / q.page_size));
  const page = Math.min(q.page, totalPages);
  return {
    data: ranked.slice((page - 1) * q.page_size, page * q.page_size),
    page,
    pageSize: q.page_size,
    total,
    totalPages,
    location,
    preferences: { sports: ctx.sports, sportSource: ctx.sportSource, usualPricePerHour: habits.typicalHourly, hasHistory: played.length > 0 },
    fullyBooked: scored.length - bookable.length,
  };
}
