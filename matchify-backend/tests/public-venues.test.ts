// Public, read-only venue pages (approved after Phase 5.4): the web app shows Discover and a venue's page to anyone.
// These are the API calls those pages make, without signing in. They must work and show only public venue facts;
// booking and reviewing must still need a player account. Local test database only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
let owner: Session;
let groundId = '';
let slotId = '';
let tomorrow = '';

beforeAll(async () => {
  let admin: Session;
  [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Open Door Arena', description: 'Public test venue', address: 'Main Road', city: 'F-7, Islamabad', phone: '051 1112222', email: 'private-venue-inbox@matchify.test', sportIds: ['sport_futsal'], status: 'active' });
  groundId = g.body.id;
  const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active' });
  expect((await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  tomorrow = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 1, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: c.body.id, date: tomorrow, start_time: '18:00', end_time: '19:00', price: 2500 });
  slotId = s.body.id;
});

describe('what a visitor’s browser can read', () => {
  it('Discover, the map, a venue’s page and its open slots all answer without signing in', async () => {
    const list = await request(app).get('/api/facilities').query({ search: 'Open Door Arena' });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain('Open Door Arena');
    expect((await request(app).get('/api/facilities/map')).status).toBe(200);
    const detail = await request(app).get(`/api/facilities/${groundId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ id: groundId, name: 'Open Door Arena', canReview: { allowed: false } });
    const slots = await request(app).get(`/api/facilities/${groundId}/availability`).query({ date: tomorrow });
    expect(slots.status).toBe(200);
    expect(slots.body[0].slots[0]).toMatchObject({ id: slotId, startTime: '18:00', price: 2500 });
  });

  it('shows no private details: no owner, no account emails, no venue inbox', async () => {
    const bodies = await Promise.all([
      request(app).get('/api/facilities').query({ search: 'Open Door Arena' }),
      request(app).get(`/api/facilities/${groundId}`),
      request(app).get('/api/facilities/map'),
    ]);
    for (const r of bodies) {
      const text = JSON.stringify(r.body);
      expect(text).not.toContain(owner.email);
      expect(text).not.toContain('private-venue-inbox@matchify.test');
      expect(text).not.toMatch(/"(owner_?id|ownerId|password\w*|email)"\s*:/i);
    }
  });
});

describe('what still needs a player account', () => {
  it('booking a slot and reviewing a venue are refused without signing in', async () => {
    expect((await request(app).post('/api/bookings').send({ slot_id: slotId, payment_method: 'cash' })).status).toBe(401);
    expect((await request(app).post(`/api/grounds/${groundId}/reviews`).send({ rating: 5, comment: 'Great' })).status).toBe(401);
  });

  it('an owner can read the venue pages but can’t book', async () => {
    expect((await request(app).get(`/api/facilities/${groundId}`).set(as(owner))).status).toBe(200);
    expect((await request(app).post('/api/bookings').set(as(owner)).send({ slot_id: slotId, payment_method: 'cash' })).status).toBe(403);
  });
});
