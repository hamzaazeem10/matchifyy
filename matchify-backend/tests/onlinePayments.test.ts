import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const flags = config as { WALLET_PAYMENTS: boolean };

afterAll(async () => {
  flags.WALLET_PAYMENTS = true;
  await pool.end();
});

describe('no online payments (WALLET_PAYMENTS off, as in production)', () => {
  let slot: string;
  beforeAll(async () => {
    flags.WALLET_PAYMENTS = false;
    const owner = await register(uniqueUser({ role: 'ground_owner' }));
    const f = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Offline Arena', description: '', address: 'Street 4', city: 'G-9, Islamabad', phone: '051 1111111', email: 'offline@arena.test', sportIds: ['sport_futsal'], status: 'active' });
    const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: f.body.id, name: 'Pitch', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [f.body.id]);
    const day = (await pool.query<{ d: string }>(`SELECT (app_now() + interval '3 day')::date::text AS d`)).rows[0]!.d;
    slot = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: c.body.id, date: day, start_time: '18:00', end_time: '19:00', price: 3000 })).body.id;
  });

  it('refuses paying from the wallet or by card, and says how to pay instead', async () => {
    const p = await register(uniqueUser());
    for (const method of ['wallet', 'card']) {
      const res = await request(app).post('/api/bookings').set(as(p)).send({ slot_id: slot, payment_method: method, idempotency_key: randomUUID() });
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/send the payment details to the owner/);
    }
    const { rows } = await pool.query('SELECT 1 FROM bookings WHERE slot_id = $1', [slot]);
    expect(rows).toHaveLength(0);
  });
});
