import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

async function day(n: number): Promise<string> {
  const { rows } = await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date AS d`, [n]);
  return rows[0]!.d;
}

let owner: Session;
let admin: Session;
let player: Session;
let facilityId: string;
let courtId: string;
let tomorrow: string;
const slotIds: string[] = [];

const find = async (query: Record<string, unknown> = {}) => {
  const res = await request(app).get('/api/facilities').query({ page_size: 50, ...query });
  return res.body.data.find((f: { id: string }) => f.id === facilityId);
};

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  player = await register(uniqueUser());
  admin = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);

  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Green Valley Arena',
    description: 'Indoor futsal in F-7.',
    address: 'Street 12',
    city: 'F-7, Islamabad',
    phone: '051 2650000',
    email: 'hello@greenvalley.pk',
    latitude: '33.7215',
    longitude: '73.0550',
    sportIds: ['sport_futsal'],
    status: 'active',
  });
  facilityId = f.body.id;
  const c = await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: 'Court A', sportId: 'sport_futsal', courtType: 'Synthetic Turf', isIndoor: 'indoor',
    capacity: '10', pricePerHour: '4000', description: '', status: 'active',
  });
  courtId = c.body.id;
  tomorrow = await day(1);
  for (const [start, end] of [['17:00', '18:00'], ['18:00', '19:00'], ['19:00', '20:00']]) {
    const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: tomorrow, start_time: start, end_time: end, price: 4000 });
    slotIds.push(s.body.id);
  }
});

describe('before approval', () => {
  it('a new facility is invisible to players', async () => {
    expect(await find()).toBeUndefined();
    expect((await request(app).get(`/api/facilities/${facilityId}`)).status).toBe(404);
    expect((await request(app).get(`/api/facilities/${facilityId}/availability`).query({ date: tomorrow })).body).toEqual([]);
  });
});

describe('admin review', () => {
  it('only admins can see the queue', async () => {
    expect((await request(app).get('/api/admin/facilities').set(as(owner))).status).toBe(403);
    expect((await request(app).get('/api/admin/facilities')).status).toBe(401);
  });

  it('lists pending applications first, with a pending count', async () => {
    const res = await request(app).get('/api/admin/facilities').set(as(admin)).query({ approval: 'pending', pageSize: 100 });
    expect(res.status).toBe(200);
    expect(res.body.pendingCount).toBeGreaterThanOrEqual(1);
    const row = res.body.data.find((r: { id: string }) => r.id === facilityId);
    expect(row).toMatchObject({ name: 'Green Valley Arena', approval: 'pending', courtsCount: 1, ownerName: owner.user.full_name });
    const searched = await request(app).get('/api/admin/facilities').set(as(admin)).query({ search: 'green valley' });
    expect(searched.body.data.some((r: { id: string }) => r.id === facilityId)).toBe(true);
  });

  it('needs a reason to reject, tells the owner, and an owner edit sends it back for review', async () => {
    const short = await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'rejected', reason: 'no' });
    expect(short.status).toBe(400);

    const rejected = await request(app)
      .patch(`/api/admin/facilities/${facilityId}/review`)
      .set(as(admin))
      .send({ decision: 'rejected', reason: 'Please add the exact street address.' });
    expect(rejected.body).toMatchObject({ approval: 'rejected', approvalReason: 'Please add the exact street address.' });

    const { rows } = await pool.query(`SELECT title, message FROM notifications WHERE user_id = $1 ORDER BY notification_id DESC LIMIT 1`, [owner.user.id]);
    expect(rows[0].title).toBe('Facility not approved');
    expect(rows[0].message).toMatch(/exact street address/);

    const again = await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' });
    expect(again.status).toBe(409);

    const current = (await request(app).get(`/api/grounds/${facilityId}`).set(as(owner))).body;
    await request(app)
      .put(`/api/grounds/${facilityId}`)
      .set(as(owner))
      // The facility form's fields only: read-only ones (id, owner_id, rating...) are refused since 6.2 hardening.
      .send({
        name: current.name, description: current.description, address: 'House 4, Street 12', city: current.city, phone: current.phone,
        email: current.email, latitude: '33.7215', longitude: '73.0550', sportIds: ['sport_futsal'], status: current.status, amenities: current.amenities,
      });
    const resubmitted = (await request(app).get(`/api/grounds/${facilityId}`).set(as(owner))).body;
    expect(resubmitted.approvalStatus).toBe('pending');
  });

  it('approving makes it visible', async () => {
    const res = await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' });
    expect(res.body.approval).toBe('approved');
    expect(await find()).toBeTruthy();
  });
});

describe('discovery', () => {
  it('summarises a visible facility for its card', async () => {
    const f = await find({ lat: 33.6844, lng: 73.0479 });
    expect(f).toMatchObject({
      name: 'Green Valley Arena',
      area: 'F-7',
      region: 'Islamabad',
      sports: [{ id: 'sport_futsal', name: 'Futsal' }],
      courtsCount: 1,
      startingPricePerHour: 4000,
      nextSlot: { date: tomorrow, startTime: '17:00', endTime: '18:00', courtName: 'Court A' },
    });
    expect(f.distanceKm).toBeGreaterThan(3);
    expect(f.distanceKm).toBeLessThan(6);
  });

  it('applies each filter', async () => {
    expect(await find({ sport_id: 'sport_futsal' })).toBeTruthy();
    expect(await find({ sport_id: 'sport_padel' })).toBeUndefined();
    expect(await find({ region: 'Islamabad' })).toBeTruthy();
    expect(await find({ region: 'Rawalpindi' })).toBeUndefined();
    expect(await find({ max_price: 4000 })).toBeTruthy();
    expect(await find({ max_price: 3999 })).toBeUndefined();
    expect(await find({ min_rating: 4 })).toBeUndefined();
    expect(await find({ has_open_slots: 'true' })).toBeTruthy();
    expect(await find({ search: 'green val' })).toBeTruthy();
    expect(await find({ search: 'futsal' })).toBeTruthy();
    expect(await find({ search: 'cricket' })).toBeUndefined();
    expect(await find({ lat: 33.6844, lng: 73.0479, max_distance_km: 10 })).toBeTruthy();
    expect(await find({ lat: 33.6844, lng: 73.0479, max_distance_km: 2 })).toBeUndefined();
  });

  it('paginates', async () => {
    const res = await request(app).get('/api/facilities').query({ page_size: 1, page: 1 });
    expect(res.body).toMatchObject({ page: 1, pageSize: 1 });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.totalPages).toBe(res.body.total);
  });

  it('shows only bookable slots in availability', async () => {
    await request(app).patch(`/api/slots/${slotIds[1]}/status`).set(as(owner)).send({ status: 'blocked' });
    await pool.query('SELECT * FROM create_booking($1, $2)', [player.user.id, slotIds[2]]);
    const res = await request(app).get(`/api/facilities/${facilityId}/availability`).query({ date: tomorrow });
    expect(res.body).toEqual([{ courtId, slots: [{ id: slotIds[0], startTime: '17:00', endTime: '18:00', price: 4000 }] }]);
  });

  it('returns the full facility page with courts, hours and review eligibility', async () => {
    const anon = await request(app).get(`/api/facilities/${facilityId}`);
    expect(anon.body).toMatchObject({
      name: 'Green Valley Arena',
      phone: '051 2650000',
      latitude: 33.7215,
      // Not opening hours (Matchify stores none) and not availability: the span of the week's slots, booked or not.
      openingHours: 'Slot times this week: 5:00 PM – 8:00 PM',
      courts: [{ id: courtId, name: 'Court A', sport: { id: 'sport_futsal' }, surface: 'Synthetic Turf', isIndoor: true, capacity: 10, pricePerHour: 4000 }],
      reviews: [],
      canReview: { allowed: false, reason: 'Sign in to review this facility.' },
    });
    const notPlayed = await request(app).get(`/api/facilities/${facilityId}`).set(as(player));
    expect(notPlayed.body.canReview).toEqual({ allowed: false, reason: 'You can review a facility after you’ve played there.' });

    // Once the booking is completed the player can review; after reviewing, they can't again.
    const { rows } = await pool.query(`UPDATE bookings SET booking_status = 'Completed' WHERE user_id = $1 RETURNING booking_id`, [player.user.id]);
    expect((await request(app).get(`/api/facilities/${facilityId}`).set(as(player))).body.canReview).toEqual({ allowed: true });
    await pool.query(`INSERT INTO ground_reviews (ground_id, user_id, booking_id, rating, review_text) VALUES ($1, $2, $3, 5, 'Great turf')`, [
      facilityId, player.user.id, rows[0].booking_id,
    ]);
    const after = (await request(app).get(`/api/facilities/${facilityId}`).set(as(player))).body;
    expect(after.canReview).toEqual({ allowed: false, reason: 'You’ve already reviewed this facility.' });
    expect(after.reviews[0]).toMatchObject({ rating: 5, comment: 'Great turf', playerName: expect.stringMatching(/^Hamza A\.$/) });
  });

  it('a bad token on a public page is treated as signed out, not an error', async () => {
    const res = await request(app).get(`/api/facilities/${facilityId}`).set('Authorization', 'Bearer not-a-token');
    expect(res.status).toBe(200);
    expect(res.body.canReview.allowed).toBe(false);
  });

  it('hides a facility when it closes or its only court goes into maintenance', async () => {
    await request(app).patch(`/api/courts/${courtId}/status`).set(as(owner)).send({ status: 'maintenance' });
    expect(await find()).toBeUndefined();
    await request(app).patch(`/api/courts/${courtId}/status`).set(as(owner)).send({ status: 'active' });
    expect(await find()).toBeTruthy();

    const off = await request(app).patch(`/api/admin/facilities/${facilityId}/status`).set(as(admin)).send({ status: 'inactive' });
    expect(off.body.status).toBe('inactive');
    expect(await find()).toBeUndefined();
    await request(app).patch(`/api/admin/facilities/${facilityId}/status`).set(as(admin)).send({ status: 'active' });
    expect(await find()).toBeTruthy();
  });

  it('admins can only open or close approved facilities', async () => {
    const pending = await request(app).post('/api/grounds').set(as(owner)).send({
      name: 'Pending Place', address: 'X', city: 'Rawalpindi', phone: '051 1111111', email: 'p@p.pk', sportIds: ['sport_futsal'],
    });
    expect(pending.status, JSON.stringify(pending.body)).toBe(201);
    const res = await request(app).patch(`/api/admin/facilities/${pending.body.id}/status`).set(as(admin)).send({ status: 'inactive' });
    expect(res.status).toBe(409);
  });
});

/*
 * Discover must never advertise a slot the booking system would refuse: the owner's advance-booking window and the
 * venue's and court's active flags apply to the card (open today, next slot), the has-open-slots filter, the venue
 * page's courts and the per-day availability, exactly as POST /api/bookings applies them.
 */
describe('Discover shows only what can be booked', () => {
  let windowOwner: Session;
  let booker: Session;
  let venueId: string;
  let courtA: string;
  let courtB: string;
  let today: string;
  let farDay: string;
  const slot: Record<string, string> = {};

  const card = async () => {
    const res = await request(app).get('/api/facilities').query({ page_size: 50, search: 'Window Courts' });
    return res.body.data.find((f: { id: string }) => f.id === venueId);
  };
  const availability = async (date: string) => (await request(app).get(`/api/facilities/${venueId}/availability`).query({ date })).body;
  const setWindow = (days: number) =>
    request(app).put('/api/owners/me/booking-settings').set(as(windowOwner))
      .send({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: days, defaultSlotMinutes: 60 });
  const bookSlot = (slotId: string) =>
    request(app).post('/api/bookings').set(as(booker)).send({ slot_id: slotId, payment_method: 'cash', idempotency_key: randomUUID() });
  const ids = (avail: { courtId: string; slots: { id: string }[] }[]) => avail.flatMap((c) => c.slots.map((s) => s.id)).sort();

  beforeAll(async () => {
    windowOwner = await register(uniqueUser({ role: 'ground_owner' }));
    booker = await register(uniqueUser());
    const g = await request(app).post('/api/grounds').set(as(windowOwner)).send({
      name: 'Window Courts', description: '', address: 'Street 9', city: 'G-9, Islamabad', phone: '051 2220000',
      email: 'w@window.pk', sportIds: ['sport_futsal'], status: 'active',
    });
    venueId = g.body.id;
    const court = async (name: string) =>
      (await request(app).post('/api/courts').set(as(windowOwner)).send({
        facilityId: venueId, name, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
      })).body.id as string;
    courtA = await court('Court A');
    courtB = await court('Court B');
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [venueId]);
    expect((await setWindow(1)).status).toBe(200);

    today = await day(0);
    farDay = await day(3);
    const add = async (key: string, courtId: string, date: string, start: string, end: string) => {
      const s = await request(app).post('/api/slots').set(as(windowOwner)).send({ court_id: courtId, date, start_time: start, end_time: end, price: 3000 });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      slot[key] = s.body.id;
    };
    // The test clock reads about midday, so these evening slots are still ahead today.
    await add('aToday', courtA, today, '20:00', '21:00');
    await add('bToday', courtB, today, '21:00', '22:00');
    await add('aFar', courtA, farDay, '17:00', '18:00'); // three days ahead: outside the owner's 1-day window
  });

  it('keeps the card, its counts and the per-day availability in the same shape', async () => {
    const c = await card();
    expect(c).toMatchObject({
      name: 'Window Courts', courtsCount: 2, startingPricePerHour: 3000, openSlotsToday: 2,
      nextSlot: { date: today, startTime: '20:00', endTime: '21:00', courtName: 'Court A' },
    });
    expect(await availability(today)).toEqual([
      { courtId: courtA, slots: [{ id: slot.aToday, startTime: '20:00', endTime: '21:00', price: 3000 }] },
      { courtId: courtB, slots: [{ id: slot.bToday, startTime: '21:00', endTime: '22:00', price: 3000 }] },
    ]);
  });

  it('does not show a slot beyond the owner’s advance-booking window, which booking would refuse', async () => {
    expect(await availability(farDay)).toEqual([{ courtId: courtA, slots: [] }, { courtId: courtB, slots: [] }]);
    const refused = await bookSlot(slot.aFar!);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toMatch(/up to 1 days ahead/);

    // With today's slots blocked, the far slot is the only one left: the card must not offer it as the next slot.
    for (const k of ['aToday', 'bToday']) await request(app).patch(`/api/slots/${slot[k]}/status`).set(as(windowOwner)).send({ status: 'blocked' });
    const none = await card();
    expect(none.openSlotsToday).toBe(0);
    expect(none.nextSlot).toBeUndefined(); // the card leaves nextSlot out when nothing is open (existing shape)
    const open = await request(app).get('/api/facilities').query({ page_size: 50, search: 'Window Courts', has_open_slots: 'true' });
    expect(open.body.data.some((f: { id: string }) => f.id === venueId)).toBe(false);
    for (const k of ['aToday', 'bToday']) await request(app).patch(`/api/slots/${slot[k]}/status`).set(as(windowOwner)).send({ status: 'available' });

    // Once the owner widens the window, the same slot is shown again.
    await setWindow(30);
    expect(ids(await availability(farDay))).toEqual([slot.aFar]);
    await setWindow(1);
  });

  it('leaves out an inactive court from availability, counts and the venue page', async () => {
    await pool.query(`UPDATE courts SET is_active = false WHERE court_id = $1`, [courtB]);
    expect(await card()).toMatchObject({ courtsCount: 1, openSlotsToday: 1 });
    expect(await availability(today)).toEqual([{ courtId: courtA, slots: [expect.objectContaining({ id: slot.aToday })] }]);
    const page = (await request(app).get(`/api/facilities/${venueId}`)).body;
    expect(page.courts.map((c: { id: string }) => c.id)).toEqual([courtA]);
    // Court B's 9–10 PM slot no longer widens the week's slot times.
    expect(page.openingHours).toBe('Slot times this week: 5:00 PM – 9:00 PM');
    expect((await bookSlot(slot.bToday!)).status).not.toBe(201);
    await pool.query(`UPDATE courts SET is_active = true WHERE court_id = $1`, [courtB]);
    expect(await card()).toMatchObject({ courtsCount: 2, openSlotsToday: 2 });
    expect((await request(app).get(`/api/facilities/${venueId}`)).body.openingHours).toBe('Slot times this week: 5:00 PM – 10:00 PM');
  });

  it('leaves out an inactive venue entirely', async () => {
    await pool.query(`UPDATE grounds SET is_active = false WHERE ground_id = $1`, [venueId]);
    expect(await card()).toBeUndefined();
    expect((await request(app).get(`/api/facilities/${venueId}`)).status).toBe(404);
    expect(await availability(today)).toEqual([]);
    expect((await bookSlot(slot.aToday!)).status).not.toBe(201);
    await pool.query(`UPDATE grounds SET is_active = true WHERE ground_id = $1`, [venueId]);
    expect(await card()).toBeTruthy();
  });

  it('every slot it shows can actually be booked', async () => {
    const shown = ids(await availability(today));
    expect(shown).toEqual([slot.aToday, slot.bToday].sort());
    for (const id of shown) expect((await bookSlot(id)).status).toBe(201);
    expect(await availability(today)).toEqual([{ courtId: courtA, slots: [] }, { courtId: courtB, slots: [] }]);
    const after = await card();
    expect(after.openSlotsToday).toBe(0);
    expect(after.nextSlot).toBeUndefined();
  });
});

describe('map', () => {
  it('returns every matching facility as a pin, and counts those not placed on the map', async () => {
    // A second visible facility without coordinates.
    const g = await request(app).post('/api/grounds').set(as(owner)).send({
      name: 'Unmapped Courts', description: '', address: 'Street 1', city: 'Saddar, Rawalpindi', phone: '051 5550000',
      email: 'u@m.pk', sportIds: ['sport_futsal'], status: 'active',
    });
    await request(app).post('/api/courts').set(as(owner)).send({
      facilityId: g.body.id, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active',
    });
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [g.body.id]);

    const res = await request(app).get('/api/facilities/map').query({ lat: 33.6844, lng: 73.0479 });
    expect(res.status).toBe(200);
    const pin = res.body.pins.find((p: { id: string }) => p.id === facilityId);
    expect(pin).toMatchObject({ name: 'Green Valley Arena', area: 'F-7', region: 'Islamabad', lat: 33.7215, lng: 73.055, sports: ['Futsal'], startingPricePerHour: 4000 });
    expect(pin.distanceKm).toBeGreaterThan(3);
    expect(res.body.pins.some((p: { id: string }) => p.id === g.body.id)).toBe(false);
    expect(res.body.withoutLocation).toBeGreaterThanOrEqual(1);

    // Same filters as the list.
    const near = await request(app).get('/api/facilities/map').query({ lat: 33.6844, lng: 73.0479, max_distance_km: 2 });
    expect(near.body.pins.some((p: { id: string }) => p.id === facilityId)).toBe(false);
    const rawalpindi = await request(app).get('/api/facilities/map').query({ region: 'Rawalpindi' });
    expect(rawalpindi.body.pins.some((p: { id: string }) => p.id === facilityId)).toBe(false);
    // List cards now carry coordinates too.
    expect(await find()).toMatchObject({ latitude: 33.7215, longitude: 73.055 });
  });
});
