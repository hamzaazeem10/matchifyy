import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  availability,
  catalogue,
  clock,
  findGrounds,
  groundDetail,
  groundPrices,
  myBookings,
  myPayments,
  resolveGround,
} from '../src/assistant/retrieval.js';
import { app, pool, register, request, uniqueUser, fitCapacity } from './helpers.js';

/*
 * The assistant's database lookups, against the local test database (tests/global-setup.ts). Every fixture lives in
 * a city of its own, so other test files' venues never show up in these results.
 */

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

const tag = randomUUID().replace(/[^a-z]/g, '').slice(0, 6) || 'zq';
const CITY = `Block 7, Retrievabad${tag}`;
const REGION = `Retrievabad${tag}`;

let owner: Session; // main venue
let owner2: Session; // venue whose owner gets suspended
let owner3: Session; // venue with a short advance-booking window
let admin: Session;
let player: Session;
let player2: Session;

const facility: Record<'main' | 'closed' | 'pending' | 'suspended' | 'shortWindow', string> = {} as never;
const court: Record<'a1' | 'a2' | 'b1' | 'closed' | 'pending' | 'suspended' | 'shortWindow', string> = {} as never;

async function day(n: number): Promise<string> {
  const { rows } = await pool.query<{ d: string }>(`SELECT to_char((app_now() + make_interval(days => $1))::date, 'YYYY-MM-DD') AS d`, [n]);
  return rows[0]!.d;
}

async function newFacility(s: Session, name: string, sportIds: string[]) {
  const res = await request(app).post('/api/grounds').set(as(s)).send({
    name, description: 'Floodlit courts and changing rooms.', address: 'Main Boulevard', city: CITY, phone: '051 2000000',
    email: 'venue@matchify.test', sportIds, status: 'active',
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function newCourt(s: Session, facilityId: string, name: string, sportId: string, price: number) {
  const res = await request(app).post('/api/courts').set(as(s)).send({
    facilityId, name, sportId, courtType: 'Turf', isIndoor: 'indoor', capacity: fitCapacity(sportId), pricePerHour: String(price), description: '', status: 'active',
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function newSlot(s: Session, courtId: string, date: string, hour: number, price = 3000) {
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
  const res = await request(app).post('/api/slots').set(as(s)).send({ court_id: courtId, date, start_time: hh(hour), end_time: hh(hour + 1), price });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

const approve = (id: string) => request(app).patch(`/api/admin/facilities/${id}/review`).set(as(admin)).send({ decision: 'approved' });
const book = (s: Session, slotId: string, method = 'cash') =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: method, idempotency_key: randomUUID() });

beforeAll(async () => {
  [owner, owner2, owner3, player, player2, admin] = await Promise.all([
    register(uniqueUser({ role: 'ground_owner' })),
    register(uniqueUser({ role: 'ground_owner' })),
    register(uniqueUser({ role: 'ground_owner' })),
    register(uniqueUser({ full_name: 'Ayesha Raza' })),
    register(uniqueUser({ full_name: 'Bilal Shah' })),
    register(uniqueUser()),
  ]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);

  facility.main = await newFacility(owner, `Quetzal Retrieval Arena ${tag}`, ['sport_futsal', 'sport_badminton']);
  court.a1 = await newCourt(owner, facility.main, 'Futsal 1', 'sport_futsal', 3000);
  court.a2 = await newCourt(owner, facility.main, 'Futsal 2', 'sport_futsal', 3000);
  court.b1 = await newCourt(owner, facility.main, 'Badminton 1', 'sport_badminton', 1200);
  expect((await approve(facility.main)).status).toBe(200);

  facility.closed = await newFacility(owner, `Closed Hall ${tag}`, ['sport_futsal']);
  court.closed = await newCourt(owner, facility.closed, 'Court C', 'sport_futsal', 2500);
  await approve(facility.closed);

  facility.pending = await newFacility(owner, `Pending Park ${tag}`, ['sport_padel']);
  court.pending = await newCourt(owner, facility.pending, 'Padel 1', 'sport_padel', 4500);

  facility.suspended = await newFacility(owner2, `Suspended Dome ${tag}`, ['sport_futsal']);
  court.suspended = await newCourt(owner2, facility.suspended, 'Court S', 'sport_futsal', 2000);
  await approve(facility.suspended);

  facility.shortWindow = await newFacility(owner3, `Window Courts ${tag}`, ['sport_futsal']);
  court.shortWindow = await newCourt(owner3, facility.shortWindow, 'Court W', 'sport_futsal', 2200);
  await approve(facility.shortWindow);
  expect(
    (await request(app).put('/api/owners/me/booking-settings').set(as(owner3)).send({
      autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 1, defaultSlotMinutes: 60,
    })).status,
  ).toBe(200);
});

describe('clock', () => {
  it("is the app's own clock (app_now, Pakistan time)", async () => {
    const c = await clock(pool);
    const { rows } = await pool.query<{ d: string }>(`SELECT to_char(app_now(), 'YYYY-MM-DD') AS d`);
    expect(c.today).toBe(rows[0]!.d);
    expect(c.time).toMatch(/^\d{2}:\d{2}$/);
    expect(c.weekday).toMatch(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/);
    expect(c.asOf.startsWith(c.today)).toBe(true);
  });
});

describe('venues', () => {
  it('lists only approved, open venues of active owners, with their database location', async () => {
    const { grounds, total } = await findGrounds(pool, { place: REGION, limit: 20 });
    const names = grounds.map((g) => g.name).sort();
    expect(names).toEqual([`Closed Hall ${tag}`, `Quetzal Retrieval Arena ${tag}`, `Suspended Dome ${tag}`, `Window Courts ${tag}`].sort());
    expect(total).toBe(4);
    const main = grounds.find((g) => g.id === facility.main)!;
    expect(main).toMatchObject({ area: 'Block 7', region: REGION, sports: ['Badminton', 'Futsal'], courts: 3, startingPricePerHour: 1200 });
    expect(main).not.toHaveProperty('phone');

    const cat = await catalogue(pool);
    expect(cat.locations.find((l) => l.region === REGION)).toEqual({ region: REGION, areas: ['Block 7'], grounds: 4 });
    expect(cat.sportsOffered.map((s) => s.name)).toContain('Futsal');
  });

  it('filters by sport and place, and finds a venue named in a sentence', async () => {
    const badminton = await findGrounds(pool, { place: REGION, sport: 'badminton' });
    expect(badminton.grounds.map((g) => g.id)).toEqual([facility.main]);
    expect((await findGrounds(pool, { place: REGION, sport: 'Padel' })).total).toBe(0); // only the pending venue has padel
    expect(await resolveGround(pool, `is quetzal retrieval arena ${tag} open tomorrow?`)).toMatchObject({ id: facility.main });
    expect(await resolveGround(pool, `what about pending park ${tag}`)).toBeNull(); // not approved, so not found
  });

  it('a new venue appears only once an admin approves it', async () => {
    expect((await findGrounds(pool, { place: REGION, search: 'Pending Park' })).total).toBe(0);
    expect(await groundDetail(pool, facility.pending)).toBeNull();
    expect((await approve(facility.pending)).status).toBe(200);
    expect((await findGrounds(pool, { place: REGION, search: 'Pending Park' })).grounds[0]).toMatchObject({ id: facility.pending, sports: ['Padel'] });
    expect((await findGrounds(pool, { place: REGION, sport: 'padel' })).total).toBe(1);
    // Back to pending for the availability checks below.
    await pool.query(`UPDATE grounds SET approval_status = 'pending' WHERE ground_id = $1`, [facility.pending]);
    expect((await findGrounds(pool, { place: REGION, sport: 'padel' })).total).toBe(0);
  });

  it('venue details carry courts, prices and booking rules, but no contact details', async () => {
    const d = (await groundDetail(pool, facility.main))!;
    expect(d.courtList).toEqual([
      { name: 'Badminton 1', sport: 'Badminton', indoor: true, surface: 'Turf', pricePerHour: 1200 },
      { name: 'Futsal 1', sport: 'Futsal', indoor: true, surface: 'Turf', pricePerHour: 3000 },
      { name: 'Futsal 2', sport: 'Futsal', indoor: true, surface: 'Turf', pricePerHour: 3000 },
    ]);
    expect(d.rules).toEqual({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 30 });
    expect(d.description).toBe('Floodlit courts and changing rooms.');
    expect(JSON.stringify(d)).not.toMatch(/051 2000000|venue@matchify\.test/);
    expect((await groundDetail(pool, facility.shortWindow))!.rules.advanceBookingDays).toBe(1);
  });
});

describe('ratings', () => {
  it('unreviewed venues have no rating and are never ranked as best rated', async () => {
    const main = (await groundDetail(pool, facility.main))!;
    expect(main).toMatchObject({ rating: null, reviewsCount: 0 });
    const best = await findGrounds(pool, { place: REGION, sort: 'rating' });
    expect(best).toEqual({ grounds: [], total: 0, unrated: 4 });
  });

  it('a real review gives a rating, and only rated venues are ranked', async () => {
    // Play a session: book, confirm, move it into the past, then settlement completes it.
    const slot = await newSlot(owner, court.b1, await day(2), 8, 1200);
    const res = await book(player, slot);
    expect(res.status).toBe(201);
    await request(app).patch(`/api/bookings/${res.body.booking.id}/confirm`).set(as(owner));
    await pool.query(
      `UPDATE slots SET slot_date = app_now()::date - 2, start_time = '10:00', end_time = '11:00' WHERE slot_id = $1`,
      [slot],
    );
    const past = await myBookings(pool, player.user.id, { scope: 'past' });
    expect(past.bookings[0]).toMatchObject({ status: 'completed', ground: `Quetzal Retrieval Arena ${tag}` });

    const review = await request(app).post(`/api/grounds/${facility.main}/reviews`).set(as(player)).send({ rating: 4, comment: 'Good lights.' });
    expect(review.status).toBe(201);

    expect(await groundDetail(pool, facility.main)).toMatchObject({ rating: 4, reviewsCount: 1 });
    const best = await findGrounds(pool, { place: REGION, sort: 'rating' });
    expect(best.grounds.map((g) => [g.id, g.rating])).toEqual([[facility.main, 4]]);
    expect(best.unrated).toBe(3);
  });
});

describe('prices', () => {
  it('reads the hourly prices owners set, and sees changes immediately', async () => {
    const before = await groundPrices(pool, { groundId: facility.main, sport: 'futsal' });
    expect(before.prices.map((p) => p.pricePerHour)).toEqual([3000, 3000]);

    const res = await request(app).put(`/api/courts/${court.a2}`).set(as(owner)).send({
      facilityId: facility.main, name: 'Futsal 2', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3600', description: '', status: 'active',
    });
    expect(res.status).toBe(200);

    const after = await groundPrices(pool, { groundId: facility.main, sport: 'futsal' });
    expect(after.prices.map((p) => [p.court, p.pricePerHour])).toEqual([['Futsal 1', 3000], ['Futsal 2', 3600]]);
    expect(after).toMatchObject({ lowest: 3000, highest: 3600 });

    const byPlace = await groundPrices(pool, { place: REGION });
    expect(byPlace.prices.some((p) => p.ground === `Pending Park ${tag}`)).toBe(false);
    expect(byPlace.lowest).toBe(1200);
  });
});

describe('availability matches what the booking system accepts', () => {
  const cases: { name: string; slot: string; date: string }[] = [];

  beforeAll(async () => {
    const d2 = await day(2);
    const d3 = await day(3);
    const d40 = await day(40);
    const add = async (name: string, s: Session, courtId: string, date: string, hour: number) => {
      const slot = await newSlot(s, courtId, date, hour);
      cases.push({ name, slot, date });
      return slot;
    };

    await add('open slot', owner, court.a1, d2, 10);
    const blocked = await add('blocked by the owner', owner, court.a1, d2, 11);
    expect((await request(app).patch(`/api/slots/${blocked}/status`).set(as(owner)).send({ status: 'blocked' })).status).toBe(200);
    const taken = await add('booked by someone else', owner, court.a1, d2, 12);
    expect((await book(player, taken)).status).toBe(201);
    const started = await add('already started', owner, court.a1, d2, 13);
    await pool.query(
      `UPDATE slots SET slot_date = (app_now() - interval '20 minutes')::date,
                        start_time = date_trunc('minute', app_now() - interval '20 minutes')::time,
                        end_time = date_trunc('minute', app_now() - interval '20 minutes')::time + interval '40 minutes'
        WHERE slot_id = $1`,
      [started],
    );
    await add('beyond the 30-day booking window', owner, court.a1, d40, 10);
    await add('court under maintenance', owner, court.a2, d2, 14);
    expect((await request(app).patch(`/api/courts/${court.a2}/status`).set(as(owner)).send({ status: 'maintenance' })).status).toBe(200);
    await add('venue temporarily closed', owner, court.closed, d2, 10);
    expect((await request(app).patch(`/api/grounds/${facility.closed}/status`).set(as(owner)).send({ status: 'temporarily_closed' })).status).toBe(200);
    await add('venue not approved', owner, court.pending, d2, 10);
    await add('owner account suspended', owner2, court.suspended, d2, 10);
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [owner2.user.id]);
    await add("beyond this owner's 1-day window", owner3, court.shortWindow, d3, 10);
  });

  it('offers exactly the slots a booking succeeds for', async () => {
    const offered = new Set<string>();
    for (const date of new Set(cases.map((c) => c.date))) {
      const res = await availability(pool, { from: date, to: date, place: REGION, limit: 50 });
      res.slots.forEach((s) => offered.add(s.slotId));
    }
    const results: Record<string, { offered: boolean; booked: boolean; status: number }> = {};
    for (const c of cases) {
      const res = await book(player2, c.slot);
      results[c.name] = { offered: offered.has(c.slot), booked: res.status === 201, status: res.status };
    }
    // Same answer from both sides, for every case.
    for (const [name, r] of Object.entries(results)) expect({ name, offered: r.offered }).toEqual({ name, offered: r.booked });
    expect(Object.entries(results).filter(([, r]) => r.offered).map(([n]) => n)).toEqual(['open slot']);
    // Refused by the booking rules themselves (not found / not bookable), never by a malformed request.
    expect(Object.fromEntries(Object.entries(results).map(([n, r]) => [n, r.status]))).toEqual({
      'open slot': 201,
      'blocked by the owner': 409,
      'booked by someone else': 409,
      'already started': 409,
      'beyond the 30-day booking window': 422,
      'court under maintenance': 409,
      'venue temporarily closed': 422,
      'venue not approved': 404,
      'owner account suspended': 404,
      "beyond this owner's 1-day window": 422,
    });
  });

  it('a slot disappears once it is booked or blocked', async () => {
    const d2 = await day(2);
    const slot = await newSlot(owner, court.a1, d2, 18);
    const blockLater = await newSlot(owner, court.a1, d2, 19);
    const ids = async () => (await availability(pool, { from: d2, place: REGION, limit: 50 })).slots.map((s) => s.slotId);
    expect(await ids()).toEqual(expect.arrayContaining([slot, blockLater]));

    expect((await book(player, slot)).status).toBe(201);
    await request(app).patch(`/api/slots/${blockLater}/status`).set(as(owner)).send({ status: 'blocked' });
    const now = await ids();
    expect(now).not.toContain(slot);
    expect(now).not.toContain(blockLater);
  });

  it("marks clashes with the player's own bookings, and hides an owner's own venue", async () => {
    const d2 = await day(2);
    const mine = await newSlot(owner, court.b1, d2, 20, 1200);
    expect((await book(player, mine)).status).toBe(201);
    const sameTime = await newSlot(owner, court.a1, d2, 20);
    const res = await availability(pool, { from: d2, place: REGION, startAfter: '20:00', startBefore: '21:00', bookerId: player.user.id });
    expect(res.slots.find((s) => s.slotId === sameTime)).toMatchObject({ clashesWithYourBooking: true });
    expect((await book(player, sameTime)).status).toBe(422); // and the booking system agrees

    const forOwner = await availability(pool, { from: d2, place: REGION, bookerId: owner.user.id });
    expect(forOwner.slots.some((s) => s.groundId === facility.main)).toBe(false);
  });

  it('filters by sport and time, never looks into the past, and caps the range', async () => {
    const d2 = await day(2);
    const res = await availability(pool, { from: d2, place: REGION, sport: 'futsal', startAfter: '20:00' });
    expect(res.slots.every((s) => s.sport === 'Futsal' && s.startTime >= '20:00')).toBe(true);

    const today = (await clock(pool)).today;
    expect((await availability(pool, { from: '2020-01-01', place: REGION })).from).toBe(today);
    const long = await availability(pool, { from: today, to: await day(60), place: REGION });
    expect(long.rangeShortened).toBe(true);
    expect(long.to).toBe(await day(13));

    const limited = await availability(pool, { from: today, to: await day(13), place: REGION, limit: 1 });
    expect(limited.slots).toHaveLength(Math.min(1, limited.total));
  });
});

describe("the user's own bookings and payments", () => {
  let cashBooking: string;
  let walletBooking: string;

  beforeAll(async () => {
    const d5 = await day(5);
    const cashSlot = await newSlot(owner, court.a1, d5, 9);
    const walletSlot = await newSlot(owner, court.a1, d5, 11);
    const cash = await book(player2, cashSlot, 'cash');
    expect(cash.status).toBe(201);
    cashBooking = cash.body.booking.reference;
    expect((await request(app).post('/api/wallet/topup').set(as(player2)).send({ amount: 5000, idempotency_key: randomUUID() })).status).toBe(201);
    const wallet = await book(player2, walletSlot, 'wallet');
    expect(wallet.status).toBe(201);
    walletBooking = wallet.body.booking.reference;
  });

  it('shows a new booking straight away, without contact details', async () => {
    const { bookings } = await myBookings(pool, player2.user.id, { scope: 'upcoming', limit: 25 });
    const b = bookings.find((x) => x.reference === cashBooking)!;
    expect(b).toMatchObject({
      status: 'pending', date: await day(5), startTime: '09:00', endTime: '10:00', ground: `Quetzal Retrieval Arena ${tag}`,
      court: 'Futsal 1', sport: 'Futsal', amount: 3000, payment: { method: 'cash', status: 'pending', amount: 3000 }, freeCancellationHours: 24,
    });
    expect(JSON.stringify(bookings)).not.toMatch(/@matchify\.test|0300\d{7}|WAL-/);
  });

  it("finds nothing for someone else's booking reference", async () => {
    expect(await myBookings(pool, player.user.id, { booking: cashBooking })).toEqual({ bookings: [], total: 0 });
    expect((await myBookings(pool, player2.user.id, { booking: cashBooking })).total).toBe(1);
    expect((await myBookings(pool, player2.user.id, { booking: 'not a reference' })).total).toBe(0);
  });

  it('refuses to run without a signed-in user', async () => {
    await expect(myBookings(pool, '')).rejects.toThrow(/signed-in user/);
    await expect(myPayments(pool, undefined as unknown as string)).rejects.toThrow(/signed-in user/);
  });

  it('follows payment status: pending, paid, refunded', async () => {
    const status = async (ref: string) => (await myPayments(pool, player2.user.id, { booking: ref })).payments[0]?.status;
    expect(await status(cashBooking)).toBe('pending');
    expect(await status(walletBooking)).toBe('paid');

    const cashId = String(Number(cashBooking.slice(3)) - 10000);
    expect((await request(app).post(`/api/bookings/${cashId}/mark-paid`).set(as(owner)).send({})).status).toBe(200);
    expect(await status(cashBooking)).toBe('paid');

    const walletId = String(Number(walletBooking.slice(3)) - 10000);
    expect((await request(app).patch(`/api/bookings/${walletId}/cancel`).set(as(player2)).send({})).status).toBe(200);
    expect(await status(walletBooking)).toBe('refunded');
    expect((await myBookings(pool, player2.user.id, { booking: walletBooking })).bookings[0]).toMatchObject({ status: 'cancelled' });

    const paid = await myPayments(pool, player2.user.id, { status: 'paid' });
    expect(paid.payments.map((p) => p.bookingReference)).toContain(cashBooking);
  });
});
