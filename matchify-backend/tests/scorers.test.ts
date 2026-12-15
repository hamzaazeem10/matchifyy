import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

afterAll(async () => {
  await pool.end();
});

describe('scorers', () => {
  let owner: Session;
  let player: Session;
  let scorer: Session;
  let stranger: Session;
  let bookingId: string;

  beforeAll(async () => {
    owner = await register(uniqueUser({ role: 'ground_owner' }));
    [player, scorer, stranger] = await Promise.all([register(), register(), register()]);
    const f = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Score Arena', description: '', address: 'Street 9', city: 'G-9, Islamabad', phone: '051 1111111', email: 'score@arena.test', sportIds: ['sport_futsal'], status: 'active' });
    const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: f.body.id, name: 'Pitch', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [f.body.id]);
    const day = (await pool.query<{ d: string }>(`SELECT (app_now() + interval '3 day')::date::text AS d`)).rows[0]!.d;
    const slot = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: c.body.id, date: day, start_time: '18:00', end_time: '19:00', price: 3000 })).body.id;
    const booked = await request(app).post('/api/bookings').set(as(player)).send({ slot_id: slot, payment_method: 'cash', idempotency_key: randomUUID() });
    expect(booked.status).toBe(201);
    bookingId = booked.body.booking.id;
  });

  it('the player asks someone to keep score; only they can see it, and the scorer is asked', async () => {
    expect((await request(app).put(`/api/bookings/${bookingId}/scorer`).set(as(player)).send({ scorerId: player.user.id })).status).toBe(422);
    expect((await request(app).put(`/api/bookings/${bookingId}/scorer`).set(as(stranger)).send({ scorerId: scorer.user.id })).status).toBe(404);

    const asked = await request(app).put(`/api/bookings/${bookingId}/scorer`).set(as(player)).send({ scorerId: scorer.user.id });
    expect(asked.status).toBe(200);
    expect(asked.body).toMatchObject({ scorer: { id: String(scorer.user.id) }, scorerStatus: 'requested', result: null });

    const list = await request(app).get('/api/scoring').set(as(scorer));
    expect(list.body.map((i: { bookingId: string }) => i.bookingId)).toContain(String(bookingId));
    expect((await request(app).get(`/api/bookings/${bookingId}/scorecard`).set(as(stranger))).status).toBe(404);
    expect((await request(app).get(`/api/bookings/${bookingId}/scorecard`).set(as(owner))).status).toBe(200);
  });

  it('the scorer must accept, and can record only once the game has started and is confirmed', async () => {
    const score = { teamA: 'Reds', teamB: 'Blues', scoreA: 3, scoreB: 2, notes: 'Close one' };
    expect((await request(app).put(`/api/bookings/${bookingId}/score`).set(as(scorer)).send(score)).status).toBe(403);
    const accepted = await request(app).post(`/api/bookings/${bookingId}/scorer/answer`).set(as(scorer)).send({ accept: true });
    expect(accepted.body.scorerStatus).toBe('accepted');

    await pool.query(`UPDATE bookings SET booking_status = 'Confirmed' WHERE booking_id = $1`, [bookingId]);
    expect((await request(app).put(`/api/bookings/${bookingId}/score`).set(as(scorer)).send(score)).status).toBe(409); // not started yet

    // The game started an hour ago.
    await pool.query(
      `UPDATE slots SET slot_date = (app_now() AT TIME ZONE 'Asia/Karachi' - interval '1 hour')::date,
         start_time = date_trunc('minute', app_now() AT TIME ZONE 'Asia/Karachi' - interval '1 hour')::time,
         end_time = date_trunc('minute', app_now() AT TIME ZONE 'Asia/Karachi')::time
       WHERE slot_id = (SELECT slot_id FROM bookings WHERE booking_id = $1)`,
      [bookingId],
    );
    expect((await request(app).put(`/api/bookings/${bookingId}/score`).set(as(scorer)).send({ ...score, teamB: 'reds' })).status).toBe(422);
    const recorded = await request(app).put(`/api/bookings/${bookingId}/score`).set(as(scorer)).send(score);
    expect(recorded.status).toBe(200);
    expect(recorded.body.result).toMatchObject({ teamA: 'Reds', teamB: 'Blues', scoreA: 3, scoreB: 2, notes: 'Close one' });

    const seen = await request(app).get(`/api/bookings/${bookingId}/scorecard`).set(as(player));
    expect(seen.body.result).toMatchObject({ scoreA: 3, scoreB: 2 });
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Score recorded'`, [player.user.id]);
    expect(rows.length).toBe(1);
  });

  it('the venue can correct the score; the scorer can no longer be changed', async () => {
    const fixed = await request(app).put(`/api/bookings/${bookingId}/score`).set(as(owner)).send({ teamA: 'Reds', teamB: 'Blues', scoreA: 4, scoreB: 2 });
    expect(fixed.body.result).toMatchObject({ scoreA: 4 });
    expect((await request(app).put(`/api/bookings/${bookingId}/scorer`).set(as(player)).send({ scorerId: stranger.user.id })).status).toBe(409);
    expect((await request(app).delete(`/api/bookings/${bookingId}/scorer`).set(as(player))).status).toBe(409);
  });
});
