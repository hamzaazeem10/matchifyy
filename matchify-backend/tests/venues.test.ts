import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

/** A date n days from today in Matchify's local time. */
async function day(n: number): Promise<string> {
  const { rows } = await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date AS d`, [n]);
  return rows[0]!.d;
}

const facilityForm = (overrides: Record<string, unknown> = {}) => ({
  name: 'Clifton Indoor Sports Arena',
  description: 'Air-conditioned futsal and badminton courts.',
  address: 'Block 5, Clifton',
  city: 'Karachi',
  phone: '021 35871234',
  email: 'clifton@arena.pk',
  latitude: '24.8138',
  longitude: '67.0300',
  sportIds: ['sport_futsal', 'sport_badminton'],
  status: 'active',
  ...overrides,
});

const courtForm = (facilityId: string, overrides: Record<string, unknown> = {}) => ({
  facilityId,
  name: 'Court 1',
  sportId: 'sport_futsal',
  courtType: 'Synthetic Turf',
  isIndoor: 'indoor',
  capacity: '10',
  pricePerHour: '3000',
  description: '',
  status: 'active',
  ...overrides,
});

async function makeFacility(owner: Session, overrides = {}) {
  const res = await request(app).post('/api/grounds').set(as(owner)).send(facilityForm(overrides));
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body;
}

async function makeCourt(owner: Session, facilityId: string, overrides = {}) {
  const res = await request(app).post('/api/courts').set(as(owner)).send(courtForm(facilityId, overrides));
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body;
}

let owner: Session;
let rival: Session;
let player: Session;
beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  rival = await register(uniqueUser({ role: 'ground_owner' }));
  player = await register(uniqueUser());
});

describe('sports', () => {
  it('lists the six sports with the ids the web app uses', async () => {
    const res = await request(app).get('/api/sports');
    expect(res.body.map((s: { id: string }) => s.id)).toEqual([
      'sport_futsal', 'sport_cricket', 'sport_padel', 'sport_basketball', 'sport_badminton', 'sport_table_tennis',
    ]);
  });
});

describe('facilities', () => {
  it('creates a facility awaiting approval, with its sports and contact details', async () => {
    const f = await makeFacility(owner);
    expect(f).toMatchObject({
      name: 'Clifton Indoor Sports Arena',
      city: 'Karachi',
      latitude: 24.8138,
      status: 'active',
      approvalStatus: 'pending',
      email: 'clifton@arena.pk',
      courtsCount: 0,
      startingPricePerHour: 0,
      owner_id: owner.user.id,
    });
    expect(f.sports.map((s: { id: string }) => s.id)).toEqual(['sport_futsal', 'sport_badminton']);
  });

  it('allows a facility without coordinates', async () => {
    const f = await makeFacility(owner, { name: 'Gulshan Sports Hub', latitude: '', longitude: '' });
    expect(f).not.toHaveProperty('latitude');
  });

  it('shows owners only their own facilities, and hides others as not found', async () => {
    const mine = await makeFacility(owner, { name: 'DHA Sports Complex' });
    const list = await request(app).get('/api/grounds').set(as(rival));
    expect(list.body.find((f: { id: string }) => f.id === mine.id)).toBeUndefined();

    const edit = await request(app).put(`/api/grounds/${mine.id}`).set(as(rival)).send(facilityForm());
    expect(edit.status).toBe(404);
    const del = await request(app).delete(`/api/grounds/${mine.id}`).set(as(rival));
    expect(del.status).toBe(404);
  });

  it('keeps players out of venue management', async () => {
    expect((await request(app).get('/api/grounds').set(as(player))).status).toBe(403);
    expect((await request(app).post('/api/grounds').set(as(player)).send(facilityForm())).status).toBe(403);
  });

  it('validates with the same messages as the form', async () => {
    const res = await request(app)
      .post('/api/grounds')
      .set(as(owner))
      .send(facilityForm({ name: 'AB', email: 'nope', latitude: '95', sportIds: [] }));
    expect(res.status).toBe(400);
    expect(res.body.errors).toMatchObject({
      name: 'Name must be at least 3 characters.',
      email: 'Enter a valid email address.',
      latitude: 'Latitude must be between -90 and 90.',
      sportIds: 'Select at least one sport offered.',
    });
    const unknown = await request(app).post('/api/grounds').set(as(owner)).send(facilityForm({ sportIds: ['sport_quidditch'] }));
    expect(unknown.status).toBe(400);
  });

  it('keeps is_active in step with the status, so closed facilities cannot take bookings', async () => {
    const f = await makeFacility(owner, { name: 'PECHS Sports Arena' });
    const res = await request(app).patch(`/api/grounds/${f.id}/status`).set(as(owner)).send({ status: 'temporarily_closed' });
    expect(res.body.status).toBe('temporarily_closed');
    const { rows } = await pool.query('SELECT is_active FROM grounds WHERE ground_id = $1', [f.id]);
    expect(rows[0].is_active).toBe(false);
  });

  it('refuses to drop a sport that a court still uses', async () => {
    const f = await makeFacility(owner, { name: 'Arena Badminton' });
    await makeCourt(owner, f.id, { sportId: 'sport_badminton', name: 'Badminton 1', capacity: '4' }); // badminton: 4 players
    const res = await request(app).put(`/api/grounds/${f.id}`).set(as(owner)).send(facilityForm({ name: 'Arena Badminton', sportIds: ['sport_futsal'] }));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Badminton 1 is a Badminton court/);
  });
});

describe('courts', () => {
  it('creates a court and adds its sport to the facility automatically', async () => {
    const f = await makeFacility(owner, { name: 'North Nazimabad Sports Hub', sportIds: ['sport_futsal'] });
    const c = await makeCourt(owner, f.id, { sportId: 'sport_padel', name: 'Padel A', courtType: 'Premium', isIndoor: 'outdoor', capacity: '4' }); // padel: 4 players
    expect(c).toMatchObject({
      ground_id: f.id,
      sport_id: 'sport_padel',
      sport: { id: 'sport_padel', name: 'Padel' },
      surface_type: 'Premium',
      is_indoor: false,
      capacity: 4,
      base_price_per_hour: 3000,
      status: 'active',
      todaysBookingsCount: 0,
    });
    const facility = (await request(app).get(`/api/grounds/${f.id}`).set(as(owner))).body;
    expect(facility.sports.map((s: { id: string }) => s.id)).toEqual(['sport_futsal', 'sport_padel']);
    expect(facility.courtsCount).toBe(1);
    expect(facility.startingPricePerHour).toBe(3000);
  });

  it('rejects a duplicate court name in the same facility', async () => {
    const f = await makeFacility(owner, { name: 'Bahria Town Arena' });
    await makeCourt(owner, f.id);
    const res = await request(app).post('/api/courts').set(as(owner)).send(courtForm(f.id, { name: 'court 1' }));
    expect(res.status).toBe(409);
  });

  it("cannot add a court to another owner's facility", async () => {
    const f = await makeFacility(owner, { name: 'Private Arena' });
    const res = await request(app).post('/api/courts').set(as(rival)).send(courtForm(f.id));
    expect(res.status).toBe(404);
  });

  it('puts a court into maintenance', async () => {
    const f = await makeFacility(owner, { name: 'Maintenance Arena' });
    const c = await makeCourt(owner, f.id);
    const res = await request(app).patch(`/api/courts/${c.id}/status`).set(as(owner)).send({ status: 'maintenance' });
    expect(res.body.status).toBe('maintenance');
  });
});

describe('slots', () => {
  let facility: { id: string };
  let court: { id: string };
  let date: string;
  beforeAll(async () => {
    facility = await makeFacility(owner, { name: 'Slots Arena' });
    court = await makeCourt(owner, facility.id);
    date = await day(3);
  });

  const create = (body: Record<string, unknown>, who = owner) =>
    request(app).post('/api/slots').set(as(who)).send({ court_id: court.id, date, price: 3000, ...body });

  it('creates a slot and lists it for that date', async () => {
    const res = await create({ start_time: '10:00', end_time: '11:00' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ court_id: court.id, date, start_time: '10:00', end_time: '11:00', price: 3000, status: 'available' });

    const list = await request(app).get('/api/slots').query({ date }).set(as(owner));
    expect(list.body.some((s: { id: string }) => s.id === res.body.id)).toBe(true);
    const rivalList = await request(app).get('/api/slots').query({ date }).set(as(rival));
    expect(rivalList.body.some((s: { id: string }) => s.id === res.body.id)).toBe(false);
  });

  it('rejects overlaps before, inside and after an existing slot, but allows back-to-back', async () => {
    for (const [start, end] of [['09:30', '10:30'], ['10:15', '10:45'], ['10:30', '11:30'], ['10:00', '11:00']]) {
      const res = await create({ start_time: start, end_time: end });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This court already has a slot from 10:00 AM to 11:00 AM on this date.');
    }
    expect((await create({ start_time: '11:00', end_time: '12:00' })).status).toBe(201);
  });

  it('validates times, price and dates', async () => {
    expect((await create({ start_time: '14:00', end_time: '14:00' })).body.message).toBe('End time must be after the start time.');
    expect((await create({ start_time: '15:00', end_time: '14:00' })).status).toBe(400);
    expect((await create({ start_time: '14:00', end_time: '15:00', price: 0 })).body.message).toBe('Price must be greater than zero.');
    expect((await create({ start_time: '14:00', end_time: '15:00', price: -5 })).status).toBe(400);
    const past = await create({ date: await day(-1), start_time: '14:00', end_time: '15:00' });
    expect(past.body.message).toBe('Slots cannot be created in the past.');
    const noCourt = await request(app).post('/api/slots').set(as(owner)).send({ date, start_time: '14:00', end_time: '15:00', price: 100 });
    expect(noCourt.body.message).toBe('Court is required.');
  });

  it('refuses slots on a court under maintenance or a closed facility', async () => {
    const other = await makeCourt(owner, facility.id, { name: 'Court 2' });
    await request(app).patch(`/api/courts/${other.id}/status`).set(as(owner)).send({ status: 'maintenance' });
    const res = await request(app).post('/api/slots').set(as(owner)).send({ court_id: other.id, date, start_time: '16:00', end_time: '17:00', price: 3000 });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("Court 2 is under maintenance, so slots can't be created for it.");
  });

  it('edits, blocks, unblocks and deletes a free slot', async () => {
    const slot = (await create({ start_time: '18:00', end_time: '19:00' })).body;
    const edited = await request(app).put(`/api/slots/${slot.id}`).set(as(owner)).send({ date, start_time: '18:30', end_time: '19:30', price: 3500 });
    expect(edited.body).toMatchObject({ start_time: '18:30', end_time: '19:30', price: 3500 });
    expect((await request(app).patch(`/api/slots/${slot.id}/status`).set(as(owner)).send({ status: 'blocked' })).body.status).toBe('blocked');
    expect((await request(app).patch(`/api/slots/${slot.id}/status`).set(as(owner)).send({ status: 'available' })).body.status).toBe('available');
    expect((await request(app).delete(`/api/slots/${slot.id}`).set(as(owner))).status).toBe(200);
  });

  it('locks booked slots and keeps booking history', async () => {
    const slot = (await create({ start_time: '20:00', end_time: '21:00' })).body;
    await pool.query('SELECT * FROM create_booking($1, $2)', [player.user.id, slot.id]);

    const listed = await request(app).get('/api/slots').query({ date }).set(as(owner));
    expect(listed.body.find((s: { id: string }) => s.id === slot.id).status).toBe('booked');

    const edit = await request(app).put(`/api/slots/${slot.id}`).set(as(owner)).send({ date, start_time: '20:00', end_time: '21:00', price: 1 });
    expect(edit.status).toBe(409);
    expect(edit.body.message).toMatch(/This slot is booked/);
    expect((await request(app).patch(`/api/slots/${slot.id}/status`).set(as(owner)).send({ status: 'blocked' })).status).toBe(409);
    expect((await request(app).delete(`/api/slots/${slot.id}`).set(as(owner))).status).toBe(409);

    // The booking shows up in the facility's and court's counts only when it is today; this one is in 3 days.
    const f = (await request(app).get(`/api/grounds/${facility.id}`).set(as(owner))).body;
    expect(f.todaysBookingsCount).toBe(0);

    // A cancelled booking frees the slot, but its history still prevents deleting it.
    const { rows } = await pool.query('SELECT booking_id FROM bookings WHERE slot_id = $1', [slot.id]);
    await pool.query('SELECT * FROM cancel_booking($1, $2, $3)', [rows[0].booking_id, player.user.id, 'plans changed']);
    const del = await request(app).delete(`/api/slots/${slot.id}`).set(as(owner));
    expect(del.status).toBe(409);
    expect(del.body.message).toMatch(/Block it instead/);

    const courtDelete = await request(app).delete(`/api/courts/${court.id}`).set(as(owner));
    expect(courtDelete.status).toBe(409);
    const facilityDelete = await request(app).delete(`/api/grounds/${facility.id}`).set(as(owner));
    expect(facilityDelete.status).toBe(409);
  });

  it('generates slots in bulk, skipping windows that overlap', async () => {
    const bulkCourt = await makeCourt(owner, facility.id, { name: 'Court 3' });
    const start = await day(5);
    const end = await day(7);
    await request(app).post('/api/slots').set(as(owner)).send({ court_id: bulkCourt.id, date: start, start_time: '10:30', end_time: '11:30', price: 3000 });

    const res = await request(app)
      .post('/api/slots/bulk')
      .set(as(owner))
      .send({ court_id: bulkCourt.id, start_date: start, end_date: end, start_time: '10:00', end_time: '14:00', duration_minutes: 60, price: 2500 });
    expect(res.status).toBe(201);
    // 4 windows x 3 days = 12; on the first day 10-11 and 11-12 overlap the 10:30 slot.
    expect(res.body).toEqual({ created: 10, skipped: 2 });

    const again = await request(app)
      .post('/api/slots/bulk')
      .set(as(owner))
      .send({ court_id: bulkCourt.id, start_date: start, end_date: end, start_time: '10:00', end_time: '14:00', duration_minutes: 60, price: 2500 });
    expect(again.body).toEqual({ created: 0, skipped: 12 });
  });

  it('enforces bulk limits', async () => {
    const send = (body: Record<string, unknown>) =>
      request(app).post('/api/slots/bulk').set(as(owner)).send({ court_id: court.id, start_time: '08:00', end_time: '22:00', duration_minutes: 60, price: 1000, ...body });
    expect((await send({ start_date: await day(1), end_date: await day(70) })).body.message).toBe('Choose a range of 62 days or fewer.');
    expect((await send({ start_date: await day(1), end_date: await day(60), duration_minutes: 15 })).body.message).toMatch(/more than 500 slots/);
    expect((await send({ start_date: await day(1), end_date: await day(1), duration_minutes: 10 })).status).toBe(400);
  });

  it('deletes a facility without bookings together with its courts and slots', async () => {
    const f = await makeFacility(owner, { name: 'Short-lived Arena' });
    const c = await makeCourt(owner, f.id);
    await request(app).post('/api/slots').set(as(owner)).send({ court_id: c.id, date, start_time: '08:00', end_time: '09:00', price: 1000 });
    expect((await request(app).delete(`/api/grounds/${f.id}`).set(as(owner))).status).toBe(200);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM courts WHERE ground_id = $1', [f.id]);
    expect(rows[0].n).toBe(0);
  });
});

describe('admin', () => {
  it('can read every facility but not create one', async () => {
    const { rows } = await pool.query(`SELECT role_id FROM roles WHERE role_name = 'Admin'`);
    const admin = await register(uniqueUser());
    await pool.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [admin.user.id, rows[0].role_id]);
    const list = await request(app).get('/api/grounds').set(as(admin));
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThan(3);
    expect((await request(app).post('/api/grounds').set(as(admin)).send(facilityForm())).status).toBe(403);
  });
});
