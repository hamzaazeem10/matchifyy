import { BOOKING_ELIGIBLE_SQL, ELIGIBLE_FROM } from '../bookings/eligibility.js';
import { ownerSettings, playerRules } from '../bookings/settings.js';
import {
  BOOKING_COLUMNS,
  BOOKING_FROM,
  bookingIdFromReference,
  settleDueBookings,
  toBooking,
  type BookingRow,
} from '../bookings/view.js';
import type { Queryable } from '../db.js';
import { listSports, sportSlug } from '../sports.js';
import { hhmm } from '../venues/access.js';
import { findFacilities, parseLocation, searchQuery, type Summary } from '../venues/discovery.js';
import { SPORTS } from './intents.js';

/*
 * Read-only lookups the assistant answers from. Every fact about venues, prices, slots, bookings and payments comes
 * from here, read from the database at the moment of the question, never from the model's memory or from earlier
 * replies in the conversation. The rules are the app's own: venues are the ones Discover shows, open slots are the
 * ones the booking system would accept (bookings/eligibility.ts), and a user's bookings and payments are read the
 * same way the Bookings screen reads them.
 *
 * Nothing here returns phone numbers, e-mail addresses, payment references or other people's data. Lookups about a
 * user take the signed-in user's id from the server-side session; there is no way to ask about someone else.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
/** The longest date range one availability lookup covers. */
export const MAX_AVAILABILITY_DAYS = 14;

function clampLimit(n: number | undefined, fallback: number, max: number): number {
  if (n === undefined || !Number.isFinite(n)) return fallback;
  return Math.min(Math.max(1, Math.floor(n)), max);
}

/** For ILIKE: the text matched literally, wherever it appears. */
function likePattern(text: string): string {
  return `%${text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const normalise = (t: string) => t.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();

// ------------------------------------------------------------------ clock

export interface Clock {
  /** Matchify local date (Pakistan time), YYYY-MM-DD. */
  today: string;
  /** HH:MM, Pakistan time. */
  time: string;
  weekday: string;
  /** Timestamp of the moment the lookups ran, Pakistan time. */
  asOf: string;
}

/** The app's own clock (app_now(), Pakistan time), so "today" means the same as it does for bookings. */
export async function clock(db: Queryable): Promise<Clock> {
  const { rows } = await db.query<Clock>(
    `SELECT to_char(n, 'YYYY-MM-DD') AS today, to_char(n, 'HH24:MI') AS time, trim(to_char(n, 'FMDay')) AS weekday,
            to_char(n, 'YYYY-MM-DD"T"HH24:MI:SS') AS "asOf"
       FROM (SELECT app_now() AS n) t`,
  );
  return rows[0]!;
}

// ------------------------------------------------------------------ venues

export interface GroundFact {
  id: string;
  name: string;
  area: string;
  region: string;
  address: string;
  sports: string[];
  courts: number;
  startingPricePerHour: number;
  /** Null when the venue has no reviews yet: never shown as a rating. */
  rating: number | null;
  reviewsCount: number;
}

function toFact(f: Summary): GroundFact {
  return {
    id: f.id,
    name: f.name,
    area: f.area,
    region: f.region,
    address: f.address,
    sports: f.sports.map((s) => s.name),
    courts: f.courtsCount,
    startingPricePerHour: f.startingPricePerHour,
    rating: f.reviewsCount > 0 ? f.rating : null,
    reviewsCount: f.reviewsCount,
  };
}

/** Every venue players can see right now (Discover's rules). */
async function visibleGrounds(db: Queryable): Promise<Summary[]> {
  return findFacilities(searchQuery.parse({}), db);
}

/** Names of every venue players can see: to check that a language-model reply names none it wasn't given. */
export async function venueNames(db: Queryable): Promise<string[]> {
  return (await visibleGrounds(db)).map((g) => g.name);
}

/**
 * Every city a facility has been registered in, approved or not (names only). Not where Matchify has venues: that is
 * catalogue(). Used to recognise a city in a model reply that the built-in spellings (places.ts) don't know yet.
 */
export async function registeredCities(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ city: string }>(`SELECT DISTINCT city FROM grounds WHERE city IS NOT NULL AND btrim(city) <> ''`);
  return [...new Set(rows.map((r) => parseLocation(r.city).region))].sort();
}

const inPlace = (f: { area: string; region: string; address: string }, place: string) => {
  const needle = normalise(place);
  return !needle || [f.area, f.region, f.address].some((p) => normalise(p).includes(needle));
};
const offers = (f: Summary, sport: string) => f.sports.some((s) => s.id === sportSlug(sport));

export interface Catalogue {
  totalGrounds: number;
  /** Where the visible venues are, from their database addresses. */
  locations: { region: string; areas: string[]; grounds: number }[];
  /** Sports that visible venues have an active court for. */
  sportsOffered: { name: string; grounds: number }[];
  /** Sports the platform lists that no visible venue offers yet. */
  sportsNotYetOffered: string[];
}

/** What exists on the platform right now: venues by city, and the sports they offer. */
export async function catalogue(db: Queryable): Promise<Catalogue> {
  const [grounds, sports] = await Promise.all([visibleGrounds(db), listSports(db)]);
  const byRegion = new Map<string, { areas: Set<string>; grounds: number }>();
  for (const g of grounds) {
    const entry = byRegion.get(g.region) ?? { areas: new Set<string>(), grounds: 0 };
    if (g.area !== g.region) entry.areas.add(g.area);
    entry.grounds += 1;
    byRegion.set(g.region, entry);
  }
  const sportsOffered = sports
    .map((s) => ({ name: s.name, grounds: grounds.filter((g) => g.sports.some((x) => x.id === s.id)).length }))
    .filter((s) => s.grounds > 0)
    .sort((a, b) => b.grounds - a.grounds || a.name.localeCompare(b.name));
  return {
    totalGrounds: grounds.length,
    locations: [...byRegion.entries()]
      .map(([region, e]) => ({ region, areas: [...e.areas].sort(), grounds: e.grounds }))
      .sort((a, b) => b.grounds - a.grounds || a.region.localeCompare(b.region)),
    sportsOffered,
    sportsNotYetOffered: sports.filter((s) => !sportsOffered.some((o) => o.name === s.name)).map((s) => s.name),
  };
}

export interface GroundSearch {
  sport?: string;
  /** A city or area ("Karachi", "Clifton", "F-7"). */
  place?: string;
  search?: string;
  sort?: 'recommended' | 'rating' | 'price_asc' | 'price_desc';
  limit?: number;
}

export interface GroundResults {
  grounds: GroundFact[];
  /** How many venues matched in all (grounds may be cut to the limit). */
  total: number;
  /**
   * With sort 'rating': matching venues left out because nobody has reviewed them yet. They are never ranked as
   * "best rated"; if every match is unrated, grounds is empty and this says how many there are.
   */
  unrated: number;
}

/** Venues matching a sport, place or name, in Discover's order or by rating or price. */
export async function findGrounds(db: Queryable, q: GroundSearch = {}): Promise<GroundResults> {
  const sort = q.sort ?? 'recommended';
  let list = (await findFacilities(searchQuery.parse({ sort, ...(q.search ? { search: q.search.slice(0, 100) } : {}) }), db))
    .filter((f) => !q.sport || offers(f, q.sport))
    .filter((f) => !q.place || inPlace(f, q.place));
  let unrated = 0;
  if (sort === 'rating') {
    const rated = list.filter((f) => f.reviewsCount > 0);
    unrated = list.length - rated.length;
    list = rated;
  }
  return { grounds: list.slice(0, clampLimit(q.limit, 5, 20)).map(toFact), total: list.length, unrated };
}

/**
 * Visible venues a piece of text may be naming, best first, with how strongly (how many distinctive words of the name
 * appear; Infinity for the full name). Generic words like "arena" or "sports" never count on their own.
 */
export async function groundCandidates(db: Queryable, text: string): Promise<{ ground: GroundFact; hits: number }[]> {
  const said = ` ${normalise(text)} `;
  if (!said.trim()) return [];
  // Generic words, and sport names ("What is padel?" is not about "Falcon Padel Club"): a full name still matches.
  const stop = new Set([
    'sports', 'sport', 'arena', 'complex', 'club', 'ground', 'grounds', 'court', 'courts', 'centre', 'center', 'hub', 'indoor', 'outdoor', 'the', 'and', 'facility', 'venue', 'hall', 'park', 'field',
    ...SPORTS.flatMap((s) => s.split(' ')), 'turf', 'pitch',
  ]);
  return (await visibleGrounds(db))
    .map((f) => {
      const name = normalise(f.name);
      if (said.includes(` ${name} `)) return { ground: toFact(f), hits: Infinity };
      const words = name.split(' ').filter((w) => w.length > 2 && !stop.has(w));
      return { ground: toFact(f), hits: words.filter((w) => said.includes(` ${w} `)).length };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.ground.name.localeCompare(b.ground.name));
}

/** The visible venue a piece of text names, if exactly one fits best ("clifton arena" -> Clifton Indoor Sports Arena). */
export async function resolveGround(db: Queryable, text: string): Promise<GroundFact | null> {
  const scored = await groundCandidates(db, text);
  // Ambiguous when another venue matches as many of the words said ("arena" alone fits many): better none than a guess.
  if (!scored[0] || (scored[1] && scored[1].hits === scored[0].hits)) return null;
  return scored[0].ground;
}

export interface ReviewFact {
  /** First name and last initial only, as on the venue page. */
  by: string;
  rating: number;
  comment: string;
  date: string;
}

/** A visible venue's latest reviews (public, as on its page). Empty when nobody has reviewed it. */
export async function groundReviews(db: Queryable, groundId: string, limit = 3): Promise<ReviewFact[]> {
  if (!(await visibleGrounds(db)).some((f) => f.id === String(groundId))) return [];
  const { rows } = await db.query<{ first_name: string; last_name: string | null; rating: number; review_text: string | null; d: string }>(
    `SELECT u.first_name, u.last_name, r.rating, r.review_text, to_char(r.created_at, 'YYYY-MM-DD') AS d
       FROM ground_reviews r JOIN users u ON u.user_id = r.user_id
      WHERE r.ground_id = $1 ORDER BY r.created_at DESC LIMIT $2`,
    [groundId, clampLimit(limit, 3, 10)],
  );
  return rows.map((r) => ({ by: r.last_name ? `${r.first_name} ${r.last_name.charAt(0)}.` : r.first_name, rating: r.rating, comment: (r.review_text ?? '').slice(0, 200), date: r.d }));
}

/** Whether the booking system would accept this slot right now (the same rules as availability). */
export async function slotBookable(db: Queryable, slotId: string, bookerId?: string): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 ${ELIGIBLE_FROM} WHERE s.slot_id = $1 AND ${BOOKING_ELIGIBLE_SQL} AND ($2::bigint IS NULL OR g.owner_id <> $2::bigint)) AS ok`,
    [slotId, bookerId ?? null],
  );
  return rows[0]!.ok;
}

export interface GroundDetail extends GroundFact {
  description: string;
  courtList: { name: string; sport: string; indoor: boolean; surface: string | null; pricePerHour: number }[];
  rules: ReturnType<typeof playerRules>;
}

/** One visible venue's public details: courts, prices and booking rules. Contact details are left out. */
export async function groundDetail(db: Queryable, groundId: string): Promise<GroundDetail | null> {
  const found = (await visibleGrounds(db)).find((f) => f.id === String(groundId));
  if (!found) return null;
  const [{ rows: g }, { rows: courts }] = await Promise.all([
    db.query<{ owner_id: string; description: string | null }>('SELECT owner_id, description FROM grounds WHERE ground_id = $1', [found.id]),
    db.query<{ court_name: string; sport_name: string; is_indoor: boolean; court_type: string | null; price_per_hour: string }>(
      `SELECT c.court_name, sp.sport_name, c.is_indoor, c.court_type, c.price_per_hour
         FROM courts c JOIN sports sp ON sp.sport_id = c.sport_id
        WHERE c.ground_id = $1 AND c.court_status = 'active' ORDER BY sp.sport_name, c.court_name`,
      [found.id],
    ),
  ]);
  const description = (g[0]?.description ?? '').trim();
  return {
    ...toFact(found),
    description: description.length > 300 ? `${description.slice(0, 297)}...` : description,
    courtList: courts.map((c) => ({
      name: c.court_name,
      sport: c.sport_name,
      indoor: c.is_indoor,
      surface: c.court_type,
      pricePerHour: Number(c.price_per_hour),
    })),
    rules: playerRules(await ownerSettings(g[0]!.owner_id, db)),
  };
}

// ------------------------------------------------------------------ prices

export interface PriceQuery {
  sport?: string;
  place?: string;
  groundId?: string;
}

export interface PriceFact {
  groundId: string;
  ground: string;
  area: string;
  region: string;
  sport: string;
  court: string;
  pricePerHour: number;
}

/** Hourly court prices at visible venues, as owners have set them now. */
export async function groundPrices(db: Queryable, q: PriceQuery = {}): Promise<{ prices: PriceFact[]; lowest: number | null; highest: number | null }> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (q.sport) {
    params.push(q.sport.trim());
    where.push(`lower(sp.sport_name) = lower($${params.length})`);
  }
  if (q.groundId) {
    params.push(q.groundId);
    where.push(`g.ground_id = $${params.length}`);
  }
  if (q.place) {
    params.push(likePattern(q.place));
    where.push(`(g.city ILIKE $${params.length} OR g.address ILIKE $${params.length})`);
  }
  const { rows } = await db.query<{ ground_id: string; ground_name: string; city: string; sport_name: string; court_name: string; price_per_hour: string }>(
    `SELECT g.ground_id, g.ground_name, g.city, sp.sport_name, c.court_name, c.price_per_hour
       FROM courts c
       JOIN grounds g ON g.ground_id = c.ground_id
       JOIN sports sp ON sp.sport_id = c.sport_id
      WHERE g.approval_status = 'approved' AND g.operating_status = 'active' AND g.is_active
        AND EXISTS (SELECT 1 FROM users o WHERE o.user_id = g.owner_id AND o.is_active)
        AND c.court_status = 'active' AND c.is_active
        ${where.map((w) => `AND ${w}`).join(' ')}
      ORDER BY c.price_per_hour, g.ground_name, c.court_name
      LIMIT 50`,
    params,
  );
  const prices = rows.map((r) => {
    const { area, region } = parseLocation(r.city);
    return { groundId: r.ground_id, ground: r.ground_name, area, region, sport: r.sport_name, court: r.court_name, pricePerHour: Number(r.price_per_hour) };
  });
  return {
    prices,
    lowest: prices.length ? Math.min(...prices.map((p) => p.pricePerHour)) : null,
    highest: prices.length ? Math.max(...prices.map((p) => p.pricePerHour)) : null,
  };
}

// ------------------------------------------------------------------ availability

export interface AvailabilityQuery {
  /** First day, YYYY-MM-DD. Defaults to today; never earlier than today. */
  from?: string;
  /** Last day, inclusive. Defaults to `from`; at most MAX_AVAILABILITY_DAYS days after it. */
  to?: string;
  /** Only slots starting at or after this time (HH:MM). */
  startAfter?: string;
  /** Only slots starting before this time (HH:MM). */
  startBefore?: string;
  sport?: string;
  place?: string;
  groundId?: string;
  /** The signed-in player asking: their own facilities are left out and clashes with their bookings are marked. */
  bookerId?: string;
  limit?: number;
}

export interface OpenSlot {
  slotId: string;
  date: string;
  startTime: string;
  endTime: string;
  price: number;
  groundId: string;
  ground: string;
  area: string;
  region: string;
  court: string;
  sport: string;
  /** True when the asking player already has a booking at an overlapping time that day (the booking would be refused). */
  clashesWithYourBooking?: boolean;
}

export interface Availability {
  from: string;
  to: string;
  /** True when the asked range was longer than one lookup covers and was cut short. */
  rangeShortened: boolean;
  slots: OpenSlot[];
  /** How many open slots matched in all; slots holds the earliest `limit` of them. */
  total: number;
}

/**
 * Slots the booking system would accept right now, by the same rules (bookings/eligibility.ts): approved, open venue
 * with an active owner, active court, slot 'Available', not started, inside the owner's advance-booking window and
 * not held by a pending or confirmed booking.
 */
export async function availability(db: Queryable, q: AvailabilityQuery = {}): Promise<Availability> {
  const now = await clock(db);
  let from = q.from && DATE.test(q.from) ? q.from : now.today;
  if (from < now.today) from = now.today;
  let to = q.to && DATE.test(q.to) && q.to >= from ? q.to : from;
  const { rows: span } = await db.query<{ last: string }>(`SELECT to_char($1::date + $2::int, 'YYYY-MM-DD') AS last`, [from, MAX_AVAILABILITY_DAYS - 1]);
  const rangeShortened = to > span[0]!.last;
  if (rangeShortened) to = span[0]!.last;

  const params: unknown[] = [from, to];
  const where = [BOOKING_ELIGIBLE_SQL, 's.slot_date BETWEEN $1::date AND $2::date'];
  const add = (value: unknown, sql: (p: string) => string) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if (q.startAfter && TIME.test(q.startAfter)) add(q.startAfter, (p) => `s.start_time >= ${p}::time`);
  if (q.startBefore && TIME.test(q.startBefore)) add(q.startBefore, (p) => `s.start_time < ${p}::time`);
  if (q.sport) add(q.sport.trim(), (p) => `lower(sp.sport_name) = lower(${p})`);
  if (q.groundId) add(q.groundId, (p) => `g.ground_id = ${p}`);
  if (q.place) add(likePattern(q.place), (p) => `(g.city ILIKE ${p} OR g.address ILIKE ${p})`);
  let clash = 'false';
  if (q.bookerId) {
    // An owner can't book at their own facility (POST /api/bookings answers 403), so those slots aren't offered.
    add(q.bookerId, (p) => `g.owner_id <> ${p}`);
    clash = `EXISTS (SELECT 1 FROM bookings mb JOIN slots ms ON ms.slot_id = mb.slot_id
                      WHERE mb.user_id = $${params.length} AND mb.booking_status IN ('Pending', 'Confirmed')
                        AND ms.slot_date = s.slot_date AND ms.start_time < s.end_time AND ms.end_time > s.start_time)`;
  }
  const limit = clampLimit(q.limit, 10, 50);
  const whereSql = where.join(' AND ');
  const [{ rows }, { rows: count }] = await Promise.all([
    db.query<{
      slot_id: string; slot_date: string; start_time: string; end_time: string; price: string; ground_id: string;
      ground_name: string; city: string; court_name: string; sport_name: string; clash: boolean;
    }>(
      `SELECT s.slot_id, to_char(s.slot_date, 'YYYY-MM-DD') AS slot_date, s.start_time, s.end_time, s.price,
              g.ground_id, g.ground_name, g.city, c.court_name, sp.sport_name, ${clash} AS clash
         ${ELIGIBLE_FROM}
        WHERE ${whereSql}
        ORDER BY s.slot_date, s.start_time, g.ground_name, c.court_name
        LIMIT ${limit}`,
      params,
    ),
    db.query<{ n: number }>(`SELECT count(*)::int AS n ${ELIGIBLE_FROM} WHERE ${whereSql}`, params),
  ]);
  return {
    from,
    to,
    rangeShortened,
    total: count[0]!.n,
    slots: rows.map((r) => {
      const { area, region } = parseLocation(r.city);
      return {
        slotId: String(r.slot_id),
        date: r.slot_date,
        startTime: hhmm(r.start_time),
        endTime: hhmm(r.end_time),
        price: Number(r.price),
        groundId: String(r.ground_id),
        ground: r.ground_name,
        area,
        region,
        court: r.court_name,
        sport: r.sport_name,
        ...(q.bookerId ? { clashesWithYourBooking: r.clash } : {}),
      };
    }),
  };
}

// ------------------------------------------------------------------ the user's own bookings and payments

export interface BookingQuery {
  /** upcoming: pending or confirmed and not over yet. past: everything else. */
  scope?: 'upcoming' | 'past' | 'all';
  /** A booking id or reference ("BK-10042"). */
  booking?: string;
  limit?: number;
}

export interface MyBooking {
  reference: string;
  status: string;
  date: string;
  startTime: string;
  endTime: string;
  ground: string;
  court: string;
  sport: string;
  amount: number;
  payment: { method: string; status: string; amount: number };
  attendance: string;
  cancellationReason?: string;
  /** For upcoming bookings: how many hours before the start the player can still cancel for free. */
  freeCancellationHours?: number;
}

function requireUser(userId: string | undefined | null): string {
  if (!userId) throw new Error('A signed-in user is required for this lookup.');
  return String(userId);
}

function bookingIdOf(text: string): string | null {
  const t = text.trim();
  return bookingIdFromReference(t) ?? (/^\d{1,9}$/.test(t) ? t : null);
}

/**
 * The signed-in user's own bookings, read the way the Bookings screen reads them (overdue ones are settled first,
 * so a finished session shows as completed). Another user's booking reference simply finds nothing.
 */
export async function myBookings(db: Queryable, userId: string, q: BookingQuery = {}): Promise<{ bookings: MyBooking[]; total: number }> {
  const uid = requireUser(userId);
  await settleDueBookings(db);
  const params: unknown[] = [uid];
  let filter = '';
  if (q.booking !== undefined) {
    const id = bookingIdOf(q.booking);
    if (!id) return { bookings: [], total: 0 };
    params.push(id);
    filter = ` AND b.booking_id = $2`;
  }
  const scope = q.scope ?? 'all';
  const { rows } = await db.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE b.user_id = $1${filter}`, params);
  const isUpcoming = (r: BookingRow) => (r.booking_status === 'Pending' || r.booking_status === 'Confirmed') && !r.session_ended;
  const chosen = rows
    .filter((r) => scope === 'all' || (scope === 'upcoming' ? isUpcoming(r) : !isUpcoming(r)))
    .sort((a, b) => {
      const ka = `${a.slot_date} ${a.start_time}`;
      const kb = `${b.slot_date} ${b.start_time}`;
      // Upcoming soonest first; history newest first.
      return scope === 'upcoming' ? ka.localeCompare(kb) : kb.localeCompare(ka);
    });
  const page = chosen.slice(0, clampLimit(q.limit, 5, 25));
  const rulesCache = new Map<string, number>();
  const bookings: MyBooking[] = [];
  for (const r of page) {
    const b = toBooking(r);
    let freeCancellationHours: number | undefined;
    if (isUpcoming(r)) {
      if (!rulesCache.has(r.owner_id)) rulesCache.set(r.owner_id, (await ownerSettings(r.owner_id, db)).freeCancellationHours);
      freeCancellationHours = rulesCache.get(r.owner_id);
    }
    // Only what the player themself sees about their booking: no phone, e-mail or payment transaction reference.
    bookings.push({
      reference: b.reference,
      status: b.status,
      date: b.booking_date,
      startTime: b.start_time,
      endTime: b.end_time,
      ground: b.facilityName,
      court: b.courtName,
      sport: b.sportName,
      amount: b.total_amount,
      payment: { method: b.payment.method, status: b.payment.status, amount: b.payment.amount },
      attendance: b.attendance,
      ...(b.cancellationReason ? { cancellationReason: b.cancellationReason } : {}),
      ...(freeCancellationHours !== undefined ? { freeCancellationHours } : {}),
    });
  }
  return { bookings, total: chosen.length };
}

export interface MyPayment {
  bookingReference: string;
  ground: string;
  date: string;
  method: string;
  status: string;
  amount: number;
  bookingStatus: string;
}

/** The signed-in user's payments, one per booking, with the same status the Bookings screen shows. */
export async function myPayments(
  db: Queryable,
  userId: string,
  q: { booking?: string; status?: string; limit?: number } = {},
): Promise<{ payments: MyPayment[]; total: number }> {
  const { bookings } = await myBookings(db, userId, { scope: 'all', ...(q.booking !== undefined ? { booking: q.booking } : {}), limit: 25 });
  const all = bookings
    .map((b) => ({ bookingReference: b.reference, ground: b.ground, date: b.date, method: b.payment.method, status: b.payment.status, amount: b.payment.amount, bookingStatus: b.status }))
    .filter((p) => !q.status || p.status === q.status);
  return { payments: all.slice(0, clampLimit(q.limit, 5, 25)), total: all.length };
}
