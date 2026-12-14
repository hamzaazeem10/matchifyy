import { randomUUID } from 'node:crypto';
// These tests move slots to "a few hours ago" today, so they assume they are not run just after midnight (PKT).
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stopListening } from '../src/notifications/live.js';
import { app, pool, register, request, uniqueUser, addPaymentAccount } from './helpers.js';

afterAll(async () => {
  await stopListening();
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

let owner: Session;
let otherOwner: Session;
let admin: Session;
let player: Session;
let flaky: Session;
let second: Session;
const player2 = () => second;
let facilityId: string;
let courtId: string;
let day: string;
const slots: Record<number, string> = {};

const book = (s: Session, slotId: string, method = 'cash') =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: method, idempotency_key: randomUUID() });
const reliability = async (s: Session) =>
  (await request(app).get('/api/players/reliability').set(as(s)).query({ ids: s.user.id })).body[s.user.id]; // own view: the full breakdown

/** Books, confirms and moves the slot so the session started a few hours ago (slot 8: 2 h, 9: 3 h, ...). */
async function playedBooking(s: Session, hour: number) {
  const hoursAgo = hour - 6;
  const res = await book(s, slots[hour]!);
  expect(res.status).toBe(201);
  const id = res.body.booking.id as string;
  await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner));
  await pool.query(
    `UPDATE slots SET slot_date = (app_now() - $2 * interval '1 hour')::date,
                      start_time = date_trunc('minute', app_now() - $2 * interval '1 hour')::time,
                      end_time = date_trunc('minute', app_now() - $2 * interval '1 hour' + interval '1 hour')::time
      WHERE slot_id = $1`,
    [slots[hour], hoursAgo],
  );
  return id;
}

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  otherOwner = await register(uniqueUser({ role: 'ground_owner' }));
  await addPaymentAccount(owner.token);
  player = await register(uniqueUser({ full_name: 'Zara Khan' }));
  flaky = await register(uniqueUser({ full_name: 'Late Larry' }));
  admin = await register(uniqueUser());
  second = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);

  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Trust Test Arena', description: '', address: 'Street 9', city: 'G-11, Islamabad', phone: '051 3000000',
    email: 'trust@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  facilityId = f.body.id;
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: 'Court T', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active',
  })).body.id;
  await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' });
  const { rows } = await pool.query<{ d: string }>(`SELECT (app_now() + interval '3 day')::date AS d`);
  day = rows[0]!.d;
  for (const h of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17]) {
    slots[h] = (await request(app).post('/api/slots').set(as(owner)).send({
      court_id: courtId, date: day, start_time: `${String(h).padStart(2, '0')}:00`, end_time: `${String(h + 1).padStart(2, '0')}:00`, price: 2000,
    })).body.id;
  }
});

describe('reliability', () => {
  it('starts new players at 80', async () => {
    expect(await reliability(player)).toEqual({ score: 80, tier: 'Good', attended: 0, noShows: 0, reviewsCount: 0, averageRating: null, isNew: true, lateCancellations: 0, missedPayments: 0, onTimePayments: 0 });
    expect((await request(app).get('/api/players/reliability').query({ ids: player.user.id })).status).toBe(401);
    expect((await request(app).get('/api/players/reliability').set(as(owner)).query({ ids: 'x' })).body).toEqual({});
  });

  it('owners and other players get the tier only, never the score or its inputs', async () => {
    const forOwner = (await request(app).get('/api/players/reliability').set(as(owner)).query({ ids: player.user.id })).body[player.user.id];
    expect(forOwner).toEqual({ reliabilityTier: 'Good', isNew: true, paysUpFront: false });
    expect(JSON.stringify(forOwner)).not.toMatch(/score|attended|noShows|averageRating/);
    const forOtherPlayer = (await request(app).get('/api/players/reliability').set(as(flaky)).query({ ids: player.user.id })).body[player.user.id];
    expect(Object.keys(forOtherPlayer).sort()).toEqual(['isNew', 'paysUpFront', 'reliabilityTier']);
    const forAdmin = (await request(app).get('/api/players/reliability').set(as(admin)).query({ ids: player.user.id })).body[player.user.id];
    expect(forAdmin).toMatchObject({ score: 80, tier: 'Good' }); // admins keep the full breakdown
  });
});

describe('attendance and no-shows', () => {
  let bookingId: string;

  it('can’t be recorded before the session starts, or by another owner', async () => {
    const res = await book(player, slots[16]!);
    await request(app).patch(`/api/bookings/${res.body.booking.id}/confirm`).set(as(owner));
    const early = await request(app).put(`/api/bookings/${res.body.booking.id}/attendance`).set(as(owner)).send({ status: 'absent' });
    expect(early.status).toBe(409);
    expect(early.body.message).toMatch(/once the session has started/);
    const pending = await book(player2(), slots[17]!);
    expect((await request(app).put(`/api/bookings/${pending.body.booking.id}/attendance`).set(as(owner)).send({ status: 'present' })).status).toBe(409);
  });

  it('marks a no-show: the score drops, it is logged, and the player is told', async () => {
    bookingId = await playedBooking(player, 8);
    expect((await request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(otherOwner)).send({ status: 'absent' })).status).toBe(404);
    expect((await request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(owner)).send({ status: 'maybe' })).status).toBe(400);

    const res = await request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(owner)).send({ status: 'absent' });
    expect(res.status).toBe(200);
    expect(res.body.attendance).toBe('absent');
    expect(res.body.history.at(-1)).toMatchObject({ label: 'Marked as no-show', tone: 'danger' });
    expect(await reliability(player)).toMatchObject({ score: 57, noShows: 1, attended: 0, isNew: false });
    const { rows } = await pool.query('SELECT reason, score_before, score_after, source FROM penalty_log WHERE booking_id = $1', [bookingId]);
    expect(rows).toEqual([{ reason: 'no_show', score_before: 100, score_after: 57, source: 'owner' }]);
    const note = await pool.query('SELECT title, message FROM notifications WHERE user_id = $1 ORDER BY notification_id DESC LIMIT 1', [player.user.id]);
    expect(note.rows[0].title).toBe('Marked as a no-show');
    expect(note.rows[0].message).toMatch(/reliability score is now 57/);
  });

  it('a correction restores the score', async () => {
    const res = await request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(owner)).send({ status: 'present' });
    expect(res.body.attendance).toBe('present');
    expect(await reliability(player)).toMatchObject({ score: 83, attended: 1, noShows: 0 });
    const { rows } = await pool.query('SELECT reason FROM penalty_log WHERE booking_id = $1 ORDER BY log_id', [bookingId]);
    expect(rows.map((r) => r.reason)).toEqual(['no_show', 'no_show_reversed']);
    const again = await request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(owner)).send({ status: 'present' });
    expect(again.status).toBe(200); // same mark again: nothing changes
    expect((await pool.query('SELECT count(*)::int AS n FROM penalty_log WHERE booking_id = $1', [bookingId])).rows[0].n).toBe(2);
  });

  it('players with repeated no-shows must pay up front', async () => {
    for (const h of [9, 10, 11]) {
      const id = await playedBooking(flaky, h);
      await request(app).put(`/api/bookings/${id}/attendance`).set(as(owner)).send({ status: 'absent' });
    }
    // Since 6.8, 3 no-shows in 30 days also pause booking (403). This test is about the pay-up-front rule, so lift the
    // pause the way an admin would (a revocation row; the suspension itself is never edited).
    await pool.query(`INSERT INTO penalty_log (user_id, reason, score_before, score_after, delta, source)
                      SELECT user_id, 'revoked:' || log_id, score_after, score_after, 0, 'admin:test' FROM penalty_log
                       WHERE user_id = $1 AND reason LIKE 'suspension:%'`, [flaky.user.id]);
    expect((await reliability(flaky)).score).toBe(36);
    const cash = await book(flaky, slots[12]!);
    expect(cash.status).toBe(422);
    expect(cash.body.message).toMatch(/reliability score is 36, so paying at the venue isn’t available/);
    const transfer = await book(flaky, slots[12]!, 'bank_transfer');
    expect(transfer.status).toBe(201);
    const { rows } = await pool.query('SELECT reliability_score FROM users WHERE user_id = $1', [flaky.user.id]);
    expect(rows[0].reliability_score).toBe(36);
  });
});


describe('facility reviews', () => {
  it('only after a completed booking, once, with a valid rating', async () => {
    const review = (s: Session, body: object) => request(app).post(`/api/grounds/${facilityId}/reviews`).set(as(s)).send(body);
    const none = await review(player2(), { rating: 5, comment: '' });
    expect(none.status).toBe(403);
    expect(none.body.message).toMatch(/after you’ve played there/);
    expect((await review(owner, { rating: 5 })).status).toBe(403);

    // The player's session at 8 has ended; settlement marks it Completed.
    await request(app).get('/api/bookings/mine').set(as(player));
    expect((await review(player, { rating: 6 })).status).toBe(400);
    expect((await review(player, { rating: 4, comment: 'x'.repeat(301) })).status).toBe(400);

    const ok = await review(player, { rating: 4, comment: '  Good lights, clean changing rooms.  ' });
    expect(ok.status).toBe(201);
    expect(ok.body[0]).toMatchObject({ playerName: 'Zara Khan', rating: 4, comment: 'Good lights, clean changing rooms.' });
    expect((await review(player, { rating: 5 })).body.message).toMatch(/already reviewed/);

    const page = await request(app).get(`/api/facilities/${facilityId}`).set(as(player));
    expect(page.body).toMatchObject({ rating: 4, reviewsCount: 1, canReview: { allowed: false } });
    expect(page.body.reviews[0].comment).toBe('Good lights, clean changing rooms.');
    const { rows } = await pool.query("SELECT message FROM notifications WHERE user_id = $1 AND title = 'New review'", [owner.user.id]);
    expect(rows[0].message).toBe('Zara Khan gave Trust Test Arena 4 stars.');
  });

  it('admins list, filter and remove reviews; the rating is recalculated', async () => {
    expect((await request(app).get('/api/admin/reviews').set(as(owner))).status).toBe(403);
    const list = await request(app).get('/api/admin/reviews').set(as(admin)).query({ search: 'trust test', kind: 'facility' });
    expect(list.body.total).toBe(1);
    const row = list.body.data[0];
    expect(row).toMatchObject({ kind: 'facility', subjectName: 'Trust Test Arena', reviewerName: 'Zara Khan', rating: 4 });
    expect((await request(app).get('/api/admin/reviews').set(as(admin)).query({ search: 'trust test', maxRating: 3 })).body.total).toBe(0);

    expect((await request(app).delete(`/api/admin/ground-reviews/${row.id}`).set(as(admin))).body).toEqual({ success: true });
    expect((await request(app).delete(`/api/admin/ground-reviews/${row.id}`).set(as(admin))).status).toBe(404);
    expect((await request(app).delete('/api/admin/player-reviews/999999').set(as(admin))).status).toBe(404);
    const page = await request(app).get(`/api/facilities/${facilityId}`);
    expect(page.body).toMatchObject({ rating: 0, reviewsCount: 0 });
  });
});

describe('notifications', () => {
  it('lists the user’s notifications with where they lead, and marks them read', async () => {
    const mine = await request(app).get('/api/notifications').set(as(player));
    expect(mine.status).toBe(200);
    const noShow = mine.body.find((n: { title: string }) => n.title === 'Marked as a no-show');
    expect(noShow).toMatchObject({ category: 'booking', read: false, actionPath: '/my-bookings' });
    const ownerList = (await request(app).get('/api/notifications').set(as(owner))).body;
    expect(ownerList.find((n: { title: string }) => n.title === 'New booking received').actionPath).toMatch(/^\/bookings\/\d+$/);
    expect(ownerList.find((n: { title: string }) => n.title === 'New review')).toMatchObject({ category: 'system', actionPath: '/facilities' });

    expect((await request(app).patch(`/api/notifications/${noShow.id}/read`).set(as(owner))).status).toBe(404);
    await request(app).patch(`/api/notifications/${noShow.id}/read`).set(as(player));
    const after = (await request(app).get('/api/notifications').set(as(player))).body;
    expect(after.find((n: { id: string }) => n.id === noShow.id).read).toBe(true);
    await request(app).patch('/api/notifications/read-all').set(as(player));
    expect((await request(app).get('/api/notifications').set(as(player))).body.every((n: { read: boolean }) => n.read)).toBe(true);
  });

  it('respects preferences, but system messages always show', async () => {
    const prefs = (await request(app).get('/api/users/me/notification-preferences').set(as(player))).body;
    expect(prefs.categories.booking).toEqual({ email: true, inApp: true });
    expect(prefs.categories.system).toEqual({ email: false, inApp: true });

    const off = { ...prefs, categories: { ...prefs.categories, booking: { email: false, inApp: false } } };
    expect((await request(app).put('/api/users/me/notification-preferences').set(as(player)).send(off)).body.categories.booking.inApp).toBe(false);
    const list = (await request(app).get('/api/notifications').set(as(player))).body;
    expect(list.some((n: { category: string }) => n.category === 'booking')).toBe(false);

    const noSystem = { ...prefs, categories: { ...prefs.categories, system: { email: false, inApp: false } } };
    expect((await request(app).put('/api/users/me/notification-preferences').set(as(player)).send(noSystem)).status).toBe(422);
    expect((await request(app).put('/api/users/me/notification-preferences').set(as(player)).send({ categories: {} })).status).toBe(400);
  });

  it('pushes a live event to the user’s open stream when a notification arrives', async () => {
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const abort = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/notifications/stream`, { headers: as(owner), signal: abort.signal });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let text = '';
      const until = async (needle: string) => {
        const deadline = Date.now() + 5000;
        while (!text.includes(needle)) {
          if (Date.now() > deadline) throw new Error(`no "${needle}" in: ${text}`);
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value);
        }
      };
      await until('event: ready');
      await pool.query("SELECT create_notification($1, 'system', 'Ping', 'Live test')", [owner.user.id]);
      await until('event: notification');
      expect(text).not.toContain('Live test'); // the stream only signals; content comes from the normal API
    } finally {
      abort.abort();
      await stopListening();
      await new Promise((r) => server.close(r));
    }
    expect((await request(app).get('/api/notifications/stream')).status).toBe(401);
  });
});
