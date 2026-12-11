// AI ground recommendations (Phase 3): ranking registered venues for a player, with reasons that come only from real
// data, and discovered map places kept apart (never bookable). Local test database only; the AI service is not
// configured (vitest.config), so the collaborative part uses the SQL co-booking count and no external AI is called.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bayesRating, scoreVenue, type PlayerContext, type VenueSignals } from '../src/ai/recommendEngine.js';
import { loadAreas, searchAreas } from '../src/ai/areas.js';
import type { Summary } from '../src/venues/discovery.js';
import { app, pool, register, request, uniqueUser, fitCapacity } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 5) || 'rq';
const N = (s: string) => `${s} ${tag}`;

interface Explanation { code: string; text: string }
interface Rec {
  facility: { id: string; name: string; rating: number; reviewsCount: number; startingPricePerHour: number; amenities: string[]; region: string; latitude?: number };
  score: number;
  matchScore: number | null;
  reasons: string[];
  explanations: Explanation[];
  openSlots: number;
  openSlotsInTime: number | null;
  distanceKm?: number;
}
interface Result {
  data: Rec[];
  total: number;
  location: { label: string; source: string; lat: number; lng: number } | null;
  preferences: { sports: string[]; sportSource: string | null; hasHistory: boolean };
  fullyBooked: number;
  nearbyUnlisted: { places: { id: string; name: string; bookable: boolean; path: string; distanceKm: number }[]; attribution: string } | null;
}

let owner: Session;
let admin: Session;
let fresh: Session;
let regular: Session;
const id: Record<string, string> = {};
const slots: Record<string, string[]> = {};
let day1 = '';
let day2 = '';

// Real OSM coordinates (the snapshot's locality points).
const F7 = { lat: 33.7204, lng: 73.0561 };
const F8 = { lat: 33.7115, lng: 73.0396 };
const G10 = { lat: 33.6777, lng: 73.0187 };
const G11 = { lat: 33.6687, lng: 72.9987 };
const SADDAR = { lat: 33.5954, lng: 73.0512 };

async function venue(key: string, name: string, city: string, where: { lat: number; lng: number } | null, sport: string, price: number, indoor: 'indoor' | 'outdoor', amenities: string[]) {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({
    name, description: '', address: 'Main Road', city, phone: '051 1112222', email: 'v@v.pk', sportIds: [sport], status: 'active', amenities,
    ...(where ? { latitude: String(where.lat), longitude: String(where.lng) } : {}),
  });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  id[key] = g.body.id;
  const c = await request(app).post('/api/courts').set(as(owner)).send({
    facilityId: g.body.id, name: 'Court 1', sportId: sport, courtType: 'Turf', isIndoor: indoor, capacity: fitCapacity(sport), pricePerHour: String(price), description: '', status: 'active',
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  return c.body.id as string;
}

async function addSlots(key: string, courtId: string, times: [string, number][]) {
  slots[key] = [];
  for (const [date, hour] of times) {
    const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date, start_time: `${hour}:00`, end_time: `${hour + 1}:00`, price: 2000 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    slots[key]!.push(s.body.id);
  }
}

async function book(s: Session, slotId: string) {
  const r = await request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: 'cash', idempotency_key: randomUUID() });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
}

const recs = async (s: Session, query: Record<string, string | number | boolean> = {}) => {
  const r = await request(app).get('/api/ai/recommendations/venues').query(query).set(as(s));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as Result;
};
const mine = (r: Result) => r.data.filter((x) => Object.values(id).includes(x.facility.id));
const rec = (r: Result, key: string) => r.data.find((x) => x.facility.id === id[key]);
const codes = (x: Rec | undefined) => (x?.explanations ?? []).map((e) => e.code);

beforeAll(async () => {
  [owner, admin, fresh, regular] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser()), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const d = (await pool.query<{ a: string; b: string }>(`SELECT to_char(app_now()::date + 1, 'YYYY-MM-DD') AS a, to_char(app_now()::date + 2, 'YYYY-MM-DD') AS b`)).rows[0]!;
  day1 = d.a;
  day2 = d.b;

  const many: [string, number][] = [[day1, 18], [day1, 19], [day1, 20], [day2, 10], [day2, 18], [day2, 19], [day2, 20]];
  // A: F-7 futsal, rated, floodlights + parking.          B: G-10 futsal, unrated, parking.
  // C: G-11 padel, outdoor, floodlights.                   D: Saddar (Rawalpindi) cricket.
  // E: futsal with no map location.                        F: futsal with no slots at all.
  // H: F-8 futsal, close to A and a similar price.          Z: futsal whose price is missing (0) in the data.
  await addSlots('A', await venue('A', N('Alpha Futsal'), 'F-7, Islamabad', F7, 'sport_futsal', 2500, 'indoor', ['Floodlights', 'Parking']), many);
  await addSlots('B', await venue('B', N('Bravo Futsal'), 'G-10, Islamabad', G10, 'sport_futsal', 2600, 'indoor', ['Parking']), many);
  await addSlots('C', await venue('C', N('Charlie Padel'), 'G-11, Islamabad', G11, 'sport_padel', 4000, 'outdoor', ['Floodlights']), many);
  await addSlots('D', await venue('D', N('Delta Cricket'), 'Saddar, Rawalpindi', SADDAR, 'sport_cricket', 1500, 'outdoor', []), many);
  await addSlots('E', await venue('E', N('Echo Futsal'), 'G-9, Islamabad', null, 'sport_futsal', 2400, 'indoor', []), many);
  await venue('F', N('Foxtrot Futsal'), 'F-7, Islamabad', F7, 'sport_futsal', 2500, 'indoor', []);
  await addSlots('H', await venue('H', N('Hotel Futsal'), 'F-8, Islamabad', F8, 'sport_futsal', 2700, 'indoor', []), many);
  await addSlots('Z', await venue('Z', N('Zulu Futsal'), 'G-10, Islamabad', G10, 'sport_futsal', 2000, 'indoor', []), many);
  await pool.query('UPDATE courts SET price_per_hour = 0 WHERE ground_id = $1', [id.Z]);
  await pool.query('UPDATE grounds SET rating = 4.7, total_reviews = 12 WHERE ground_id = $1', [id.A]);
  await pool.query('UPDATE grounds SET rating = 4.5, total_reviews = 5 WHERE ground_id = $1', [id.C]);
  await pool.query('UPDATE grounds SET rating = 4.6, total_reviews = 10 WHERE ground_id = $1', [id.H]);

  // The regular plays futsal at A; two other players play at A and also at C.
  await book(regular, slots.A![0]!);
  await book(regular, slots.A![3]!);
  for (const [i, peer] of [await register(uniqueUser()), await register(uniqueUser())].entries()) {
    await book(peer, slots.A![1 + i]!);
    await book(peer, slots.C![i]!);
  }
});

describe('scoring rules (pure)', () => {
  const base: Summary = {
    id: '1', name: 'X', address: '', area: 'F-7', region: 'Islamabad', rating: 0, reviewsCount: 0, sports: [{ id: 'sport_futsal', name: 'Futsal' }], amenities: [],
    courtsCount: 1, startingPricePerHour: 2000, openSlotsToday: 0, latitude: F7.lat, longitude: F7.lng,
  } as Summary;
  const sig: VenueSignals = { openSlots: 3, openInTime: null, hasIndoor: true, hasOutdoor: false, recentBookings: 0, coPlayers: null, aiSimilarity: null };
  const ctx: PlayerContext = { sports: [], sportSource: null, origin: null, originLabel: null, budget: null, usualPrice: null, amenities: [], indoor: null, time: null, days: 7, played: [] };

  it('an unrated venue sits at the prior: below a well-rated one, above a poorly rated one, and says nothing about rating', () => {
    expect(bayesRating(0, 0)).toBe(3.5);
    const unrated = scoreVenue(base, sig, ctx);
    const good = scoreVenue({ ...base, rating: 4.8, reviewsCount: 20 }, sig, ctx);
    const poor = scoreVenue({ ...base, rating: 2, reviewsCount: 20 }, sig, ctx);
    expect(good.score).toBeGreaterThan(unrated.score);
    expect(unrated.score).toBeGreaterThan(poor.score);
    expect(codes(unrated as unknown as Rec)).not.toContain('rating');
  });

  it('without anything personal there is no match score, only an order', () => {
    expect(scoreVenue(base, sig, ctx).matchScore).toBeNull();
    expect(scoreVenue(base, sig, { ...ctx, sports: ['Futsal'], sportSource: 'asked' }).matchScore).toEqual(expect.any(Number));
  });

  it('a venue without a price or map location never gets a price or distance reason', () => {
    const r = scoreVenue({ ...base, startingPricePerHour: 0, latitude: undefined, longitude: undefined }, sig, { ...ctx, budget: 3000, origin: F7, originLabel: 'F-7' });
    expect(codes(r as unknown as Rec)).not.toContain('budget');
    expect(codes(r as unknown as Rec)).not.toContain('nearby');
    expect(r.distanceKm).toBeNull();
  });
});

describe('areas from OpenStreetMap', () => {
  it('offers real localities with their own coordinates, and not ones the map data lacks', () => {
    const { all, featured } = loadAreas();
    expect(all.length).toBeGreaterThan(300);
    expect(featured.find((a) => a.name === 'F-7')).toMatchObject({ city: 'Islamabad', lat: expect.closeTo(33.72, 1) });
    expect(featured.some((a) => a.city === 'Rawalpindi' && a.name === 'Saddar')).toBe(true);
    expect(all.some((a) => a.name === 'F-9')).toBe(false); // not in the snapshot: never invented
    expect(searchAreas('bahria phase', undefined).every((a) => /bahria/i.test(a.name))).toBe(true);
  });

  it('the area list endpoint searches by name and city', async () => {
    const r = await request(app).get('/api/ai/recommendations/areas').query({ q: 'satellite', city: 'Rawalpindi' }).set(as(fresh));
    expect(r.status).toBe(200);
    expect(r.body[0]).toMatchObject({ id: expect.stringMatching(/^rawalpindi-/), name: expect.stringMatching(/Satellite Town/), lat: expect.any(Number) });
  });
});

describe('GET /api/ai/recommendations/venues', () => {
  it('needs a signed-in user', async () => {
    expect((await request(app).get('/api/ai/recommendations/venues')).status).toBe(401);
    expect((await request(app).get('/api/ai/recommendations/areas')).status).toBe(401);
  });

  it('refuses invalid input', async () => {
    const bad = async (query: Record<string, string>) => (await request(app).get('/api/ai/recommendations/venues').query(query).set(as(fresh))).status;
    expect(await bad({ sport: 'sport_quidditch' })).toBe(400);
    expect(await bad({ amenities: 'Floodlights,Helipad' })).toBe(400);
    expect(await bad({ lat: '33.7' })).toBe(400);
    expect(await bad({ lat: '95', lng: '73' })).toBe(400);
    expect(await bad({ area: 'islamabad-nowhere' })).toBe(400);
    expect(await bad({ radius_km: '0' })).toBe(400);
    expect(await bad({ page_size: '500' })).toBe(400);
    expect(await bad({ max_price: '-1' })).toBe(400);
    expect(await bad({ city: 'Lahore' })).toBe(400);
    expect(await bad({ time: 'midnight' })).toBe(400);
  });

  it('works for a new player with no history (cold start): no history reasons, still ranked', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', page_size: 20 });
    expect(r.preferences).toMatchObject({ hasHistory: false, sportSource: 'asked' });
    expect(mine(r).length).toBeGreaterThan(0);
    for (const x of r.data) {
      expect(codes(x)).not.toContain('played_here');
      expect(codes(x)).not.toContain('similar_players');
      expect(codes(x)).not.toContain('similar_venue');
    }
  });

  it('uses a regular player’s history: their own venue, venues like it, and where players like them book', async () => {
    const r = await recs(regular, { page_size: 20, area: 'islamabad-f-7' });
    expect(r.preferences.hasHistory).toBe(true);
    expect(r.preferences.sports).toContain('Futsal');
    expect(codes(rec(r, 'A'))).toContain('played_here');
    expect(rec(r, 'H')?.explanations.find((e) => e.code === 'similar_venue')?.text).toContain(N('Alpha Futsal'));
    expect(codes(rec(r, 'C'))).toContain('similar_players'); // two other players play at A and at C
    expect(codes(rec(r, 'B'))).not.toContain('similar_players');
  });

  it('matches the sport asked for, and only that sport', async () => {
    const r = await recs(fresh, { sport: 'sport_padel', page_size: 20 });
    expect(rec(r, 'C')?.reasons).toContain('Has Padel, the sport you chose');
    expect(rec(r, 'A')).toBeUndefined();
    expect(rec(r, 'D')).toBeUndefined();
  });

  it('ranks by distance from the device location, with the distance in the reason', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', lat: F7.lat, lng: F7.lng, page_size: 20 });
    const order = mine(r).map((x) => x.facility.id);
    expect(order.indexOf(id.A!)).toBeLessThan(order.indexOf(id.B!));
    expect(rec(r, 'A')?.distanceKm).toBe(0);
    expect(rec(r, 'A')?.reasons).toContain('Under 1 km from your location');
    expect(rec(r, 'B')?.distanceKm).toBeGreaterThan(5);
    expect(codes(rec(r, 'B'))).not.toContain('nearby');
    expect(r.location).toMatchObject({ source: 'device', label: 'your location' });
  });

  it('measures from a picked area when the device location isn’t shared', async () => {
    const r = await recs(fresh, { area: 'islamabad-f-7', sport: 'sport_futsal', page_size: 20 });
    expect(r.location).toMatchObject({ source: 'area', label: 'F-7' });
    expect(rec(r, 'H')?.reasons.some((t) => /km from F-7$/.test(t))).toBe(true);
  });

  it('keeps venues without a map location, but never calls them near', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', lat: F7.lat, lng: F7.lng, page_size: 20 });
    const e = rec(r, 'E')!;
    expect(e).toBeDefined();
    expect(e.distanceKm).toBeUndefined();
    expect(codes(e)).not.toContain('nearby');
    const order = mine(r).map((x) => x.facility.id);
    expect(order.indexOf(id.E!)).toBeGreaterThan(order.indexOf(id.A!));
    // A radius needs a location, so a venue that isn't on the map is left out of a radius search.
    expect(rec(await recs(fresh, { sport: 'sport_futsal', lat: F7.lat, lng: F7.lng, radius_km: 3, page_size: 20 }), 'E')).toBeUndefined();
  });

  it('filters by budget, saying so only for venues with a known price', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', max_price: 2550, page_size: 20 });
    expect(rec(r, 'B')).toBeUndefined(); // 2,600 is over
    expect(rec(r, 'A')?.reasons).toContain('From PKR 2,500/hr, within your PKR 2,550 budget');
    const z = rec(r, 'Z')!; // price missing in the data
    expect(z).toBeDefined();
    expect(codes(z)).not.toContain('budget');
    expect(codes(z)).not.toContain('usual_price');
  });

  it('rates by reviews: a well-reviewed venue above an otherwise equal unrated one, and no rating claim without reviews', async () => {
    // H and B: both futsal, same number of open slots, no location given; only H has reviews.
    const r = await recs(fresh, { sport: 'sport_futsal', page_size: 20 });
    const order = mine(r).map((x) => x.facility.id);
    expect(rec(r, 'H')!.openSlots).toBe(rec(r, 'B')!.openSlots);
    expect(order.indexOf(id.H!)).toBeLessThan(order.indexOf(id.B!));
    expect(rec(r, 'H')?.reasons).toContain('Rated 4.6 from 10 reviews');
    expect(rec(r, 'A')?.reasons).toContain('Rated 4.7 from 12 reviews');
    expect(codes(rec(r, 'B'))).not.toContain('rating');
  });

  it('requires every amenity asked for', async () => {
    const r = await recs(fresh, { amenities: 'Floodlights,Parking', page_size: 20 });
    expect(rec(r, 'A')?.reasons).toContain('Has floodlights and parking');
    expect(rec(r, 'B')).toBeUndefined(); // parking only
    expect(rec(r, 'C')).toBeUndefined(); // floodlights only
  });

  it('only recommends venues with open slots, unless asked to include full ones', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', page_size: 20 });
    expect(rec(r, 'F')).toBeUndefined();
    expect(r.fullyBooked).toBeGreaterThanOrEqual(1);
    const all = await recs(fresh, { sport: 'sport_futsal', include_full: true, page_size: 20 });
    expect(rec(all, 'F')).toMatchObject({ openSlots: 0 });
    expect(codes(rec(all, 'F'))).not.toContain('slots');
  });

  it('counts open slots in the chosen time of day', async () => {
    const r = await recs(fresh, { sport: 'sport_futsal', time: 'morning', page_size: 20 });
    expect(rec(r, 'A')).toBeUndefined(); // A's only morning slot is booked, so it has nothing to offer then
    expect(rec(r, 'B')?.reasons).toContain('1 open morning slot in the next 7 days');
  });

  it('prefers indoor or outdoor courts when asked, from the courts’ own data', async () => {
    const r = await recs(fresh, { indoor: 'outdoor', page_size: 20 });
    expect(rec(r, 'C')?.reasons).toContain('Has outdoor courts, as you prefer');
    expect(codes(rec(r, 'A'))).not.toContain('outdoor');
  });

  it('filters Islamabad and Rawalpindi', async () => {
    const isb = await recs(fresh, { city: 'Islamabad', page_size: 20 });
    expect(rec(isb, 'D')).toBeUndefined();
    expect(isb.data.every((x) => x.facility.region === 'Islamabad')).toBe(true);
    const rwp = await recs(fresh, { city: 'Rawalpindi', page_size: 20 });
    expect(rec(rwp, 'D')).toBeDefined();
    expect(rwp.data.every((x) => x.facility.region === 'Rawalpindi')).toBe(true);
  });

  it('returns an empty list, not an error, when nothing fits', async () => {
    const r = await recs(fresh, { max_price: 1, min_rating: 5 });
    expect(r).toMatchObject({ data: [], total: 0 });
  });

  it('never makes up a reason: each one is backed by the venue’s own numbers', async () => {
    for (const r of [await recs(fresh, { area: 'islamabad-f-7', page_size: 20 }), await recs(regular, { lat: F7.lat, lng: F7.lng, max_price: 3000, page_size: 20 })]) {
      for (const x of r.data) {
        expect(x.reasons).toEqual(x.explanations.map((e) => e.text));
        for (const e of x.explanations) {
          if (e.code === 'rating') expect(x.facility.reviewsCount).toBeGreaterThanOrEqual(3);
          if (e.code === 'nearby') expect(e.text).toContain(x.distanceKm! < 1 ? 'Under 1 km' : `${x.distanceKm} km`);
          if (e.code === 'slots') expect(e.text.startsWith(String(x.openSlotsInTime ?? x.openSlots))).toBe(true);
          if (e.code === 'budget') expect(x.facility.startingPricePerHour).toBeGreaterThan(0);
          if (e.code === 'amenities') expect(x.facility.amenities.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('lists map places nearby separately, never as bookable venues', async () => {
    const r = await recs(fresh, { area: 'islamabad-f-7', page_size: 20 });
    const places = r.nearbyUnlisted!.places;
    expect(places.length).toBeGreaterThan(0);
    expect(r.nearbyUnlisted!.attribution).toMatch(/OpenStreetMap/);
    const venueIds = new Set(r.data.map((x) => x.facility.id));
    for (const p of places) {
      expect(p.bookable).toBe(false);
      expect(p.path).toBe(`/explore/${p.id}`);
      expect(venueIds.has(p.id)).toBe(false);
      expect(p.distanceKm).toBeLessThanOrEqual(10);
      expect(p).not.toHaveProperty('price');
      expect(p).not.toHaveProperty('rating');
    }
    // Every recommendation is a registered venue in the database.
    const { rowCount } = await pool.query('SELECT 1 FROM grounds WHERE ground_id = ANY($1::bigint[])', [[...venueIds]]);
    expect(rowCount).toBe(venueIds.size);
    // Without any location there is nothing to be "nearby".
    expect((await recs(fresh)).nearbyUnlisted).toBeNull();
  });

  it('shows no other player’s details', async () => {
    const r = await recs(fresh, { area: 'islamabad-f-7', page_size: 20 });
    const text = JSON.stringify(r);
    expect(text).not.toContain(regular.email);
    expect(text).not.toMatch(/user_id|email|phone/);
  });

  it('keeps the old endpoint’s shape', async () => {
    const r = await request(app).get('/api/ai/recommendations').set(as(regular));
    expect(r.status).toBe(200);
    for (const x of r.body) expect(Object.keys(x).sort()).toEqual(['facility', 'reasons', 'score']);
  });
});
