// Admin → Facilities says why an approved venue still isn't shown to players (the same rules Discover applies).
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let groundId = '';

afterAll(async () => {
  try {
    if (groundId) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

describe('admin: hidden approved venues', () => {
  it('reports no courts, then nothing once a court exists, then a suspended owner', async () => {
    const [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
    const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Hidden ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Hiddenabad`, phone: '051 1112222', email: 'h@h.pk', sportIds: ['sport_futsal'], status: 'active' });
    groundId = g.body.id;
    await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' });
    const row = async () => (await request(app).get('/api/admin/facilities').query({ search: `Hidden ${tag}`, status: 'all' }).set(as(admin))).body.data.find((f: { id: string }) => f.id === groundId);

    expect((await row()).hiddenReason).toBe('no_courts');
    await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' });
    expect((await row()).hiddenReason).toBeUndefined();
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [owner.user.id]);
    expect((await row()).hiddenReason).toBe('owner_inactive');
  });
});
