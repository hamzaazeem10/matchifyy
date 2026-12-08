import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setMailer } from '../src/mail.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: { token: string }) => ({ Authorization: `Bearer ${s.token}` });

const mail: { to: string; subject: string; text: string }[] = [];
setMailer({
  async sendPasswordReset() {},
  async send(to, subject, text) {
    mail.push({ to, subject, text });
  },
});

let owner: Session;
let otherOwner: Session;
let admin: Session;
let player: Session;
let facilityId: string;
let otherFacilityId: string;
let courtA: string;
let courtB: string;
let otherCourt: string;
let d2: string; // two days ahead
let d2Dow: number; // ISO weekday of d2

async function day(n: number): Promise<string> {
  const { rows } = await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date::text AS d`, [n]);
  return rows[0]!.d;
}
const book = (s: Session, slotId: string, method = 'wallet') =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: method, idempotency_key: randomUUID() });
const slot = (s: Session, court: string, date: string, start: string, end: string, price = 3000, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/slots').set(as(s)).send({ court_id: court, date, start_time: start, end_time: end, price, ...extra });

async function facility(s: Session, name: string) {
  const f = await request(app).post('/api/grounds').set(as(s)).send({
    name, description: '', address: 'Street 1', city: 'F-7, Islamabad', phone: '051 2000000', email: 'arena@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  await request(app).patch(`/api/admin/facilities/${f.body.id}/review`).set(as(admin)).send({ decision: 'approved' });
  return f.body.id as string;
}
const court = async (s: Session, facility: string, name: string) =>
  (await request(app).post('/api/courts').set(as(s)).send({
    facilityId: facility, name, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
  })).body.id as string;

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner', full_name: 'Owais Owner' }));
  otherOwner = await register(uniqueUser({ role: 'ground_owner' }));
  player = await register(uniqueUser({ full_name: 'Sana Player' }));
  admin = await register(uniqueUser({ full_name: 'Ayesha Admin' }));
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  // The admin role is read from the database on every request; sign in again for a token that says admin.
  admin = { ...admin, token: (await request(app).post('/api/auth/login').send({ email: admin.email, password: admin.password })).body.token };

  facilityId = await facility(owner, 'Reports Arena');
  otherFacilityId = await facility(otherOwner, 'Elsewhere Courts');
  courtA = await court(owner, facilityId, 'Court A');
  courtB = await court(owner, facilityId, 'Court B');
  otherCourt = await court(otherOwner, otherFacilityId, 'Pitch 1');
  d2 = await day(2);
  d2Dow = (await pool.query<{ d: number }>(`SELECT extract(isodow FROM $1::date)::int AS d`, [d2])).rows[0]!.d;
  await request(app).post('/api/wallet/topup').set(as(player)).send({ amount: 50000, idempotency_key: randomUUID() });
});

describe('migration 009', () => {
  it('can run twice', async () => {
    const sql = readFileSync(join(import.meta.dirname, '..', 'db/migrations/009_admin_pricing_staff.sql'), 'utf8');
    await expect(pool.query(sql)).resolves.toBeDefined();
  });
});

// ------------------------------------------------------------------ pricing
describe('peak pricing', () => {
  let ruleId: string;

  it('validates rules', async () => {
    const bad = await request(app).post('/api/pricing/rules').set(as(owner)).send({
      facilityId, name: 'x', days: [], startTime: '18:00', endTime: '17:00', adjustType: 'percent', adjustValue: 500,
    });
    expect(bad.status).toBe(400);
    const notMine = await request(app).post('/api/pricing/rules').set(as(owner)).send({
      facilityId: otherFacilityId, name: 'Evenings', days: [1], startTime: '18:00', endTime: '22:00', adjustType: 'percent', adjustValue: 20,
    });
    expect(notMine.status).toBe(404);
    expect((await request(app).get('/api/pricing/rules').set(as(player))).status).toBe(403);
  });

  it('prices new slots in the window, court rules beating facility rules', async () => {
    const r = await request(app).post('/api/pricing/rules').set(as(owner)).send({
      facilityId, name: 'Evening peak', days: [d2Dow], startTime: '18:00', endTime: '24:00', adjustType: 'percent', adjustValue: 25,
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Evening peak', days: [d2Dow], startTime: '18:00', endTime: '24:00', adjustValue: 25, active: true });
    ruleId = r.body.id;
    const fixed = await request(app).post('/api/pricing/rules').set(as(owner)).send({
      facilityId, courtId: courtB, name: 'Court B prime', days: [d2Dow], startTime: '19:00', endTime: '21:00', adjustType: 'fixed', adjustValue: 5000,
    });
    expect(fixed.status).toBe(201);

    const offPeak = await slot(owner, courtA, d2, '10:00', '11:00');
    expect(offPeak.body).toMatchObject({ price: 3000 });
    expect(offPeak.body.pricing_rule).toBeUndefined();
    const peak = await slot(owner, courtA, d2, '18:00', '19:00');
    expect(peak.body).toMatchObject({ price: 3750, base_price: 3000, pricing_rule: { name: 'Evening peak' } });
    const late = await slot(owner, courtA, d2, '23:00', '23:59');
    expect(late.body.price).toBeGreaterThan(3000);
    const ninety = await slot(owner, courtB, d2, '19:00', '20:30', 4500);
    expect(ninety.body).toMatchObject({ price: 7500, pricing_rule: { name: 'Court B prime' } }); // 5000/hr x 1.5h
    const optOut = await slot(owner, courtB, d2, '18:00', '19:00', 3000, { apply_pricing: false });
    expect(optOut.body.price).toBe(3000);

    const preview = await request(app).get('/api/pricing/preview').set(as(owner))
      .query({ court_id: courtA, date: d2, start_time: '20:00', end_time: '21:00', price: 2000 });
    expect(preview.body).toMatchObject({ price: 2500, rule: { name: 'Evening peak' } });
  });

  it('bulk slots follow the rules', async () => {
    const res = await request(app).post('/api/slots/bulk').set(as(owner)).send({
      court_id: courtA, start_date: d2, end_date: d2, start_time: '16:00', end_time: '18:00', duration_minutes: 60, price: 3000,
    });
    expect(res.body.created).toBe(2);
    const later = await request(app).post('/api/slots/bulk').set(as(owner)).send({
      court_id: courtA, start_date: d2, end_date: d2, start_time: '19:00', end_time: '21:00', duration_minutes: 60, price: 3000,
    });
    expect(later.body.created).toBe(2);
    const { rows } = await pool.query<{ t: string; price: string }>(
      `SELECT to_char(start_time, 'HH24:MI') AS t, price FROM slots WHERE court_id = $1 AND slot_date = $2 AND start_time IN ('16:00', '17:00', '19:00', '20:00') ORDER BY start_time`,
      [courtA, d2],
    );
    expect(rows.map((r) => [r.t, Number(r.price)])).toEqual([['16:00', 3000], ['17:00', 3000], ['19:00', 3750], ['20:00', 3750]]);
  });

  it('re-prices open slots on request, never booked ones; a hand-set price is final', async () => {
    const booked = (await slot(owner, courtA, d2, '21:00', '22:00')).body;
    expect(booked.price).toBe(3750);
    expect((await book(player, booked.id)).status).toBe(201);

    await request(app).put(`/api/pricing/rules/${ruleId}`).set(as(owner)).send({
      facilityId, name: 'Evening peak', days: [d2Dow], startTime: '18:00', endTime: '24:00', adjustType: 'percent', adjustValue: 50,
    });
    const applied = await request(app).post('/api/pricing/apply').set(as(owner)).send({ facilityId });
    expect(applied.status).toBe(200);
    expect(applied.body.updated).toBeGreaterThanOrEqual(3);
    const price = async (start: string, courtId = courtA) =>
      Number((await pool.query<{ price: string }>('SELECT price FROM slots WHERE court_id = $1 AND slot_date = $2 AND start_time = $3', [courtId, d2, start])).rows[0]!.price);
    expect(await price('19:00')).toBe(4500);
    expect(await price('21:00')).toBe(3750); // booked: unchanged
    expect(await price('10:00')).toBe(3000);

    // Switching the rule off and applying puts the normal price back.
    await request(app).patch(`/api/pricing/rules/${ruleId}/status`).set(as(owner)).send({ active: false });
    await request(app).post('/api/pricing/apply').set(as(owner)).send({ facilityId });
    expect(await price('19:00')).toBe(3000);
    await request(app).patch(`/api/pricing/rules/${ruleId}/status`).set(as(owner)).send({ active: true });

    const id = (await pool.query<{ slot_id: string }>(`SELECT slot_id FROM slots WHERE court_id = $1 AND slot_date = $2 AND start_time = '20:00'`, [courtA, d2])).rows[0]!.slot_id;
    const edited = await request(app).put(`/api/slots/${id}`).set(as(owner)).send({ date: d2, start_time: '20:00', end_time: '21:00', price: 2800 });
    expect(edited.body.price).toBe(2800);
    expect(edited.body.pricing_rule).toBeUndefined();

    const list = await request(app).get('/api/pricing/rules').set(as(owner));
    expect(list.body).toHaveLength(2);
    expect((await request(app).get('/api/pricing/rules').set(as(otherOwner))).body).toHaveLength(0);
    expect((await request(app).delete(`/api/pricing/rules/${ruleId}`).set(as(otherOwner))).status).toBe(404);
  });
});

// ------------------------------------------------------------------ dashboard + analytics
describe('owner dashboard and analytics', () => {
  it('owner dashboard counts only their own facilities', async () => {
    const today = await day(0);
    // A session later today, paid by wallet and confirmed.
    const s = (await slot(owner, courtB, today, '22:00', '23:00', 3000, { apply_pricing: false })).body;
    const b = await book(player, s.id);
    await request(app).patch(`/api/bookings/${b.body.booking.id}/confirm`).set(as(owner));
    await slot(owner, courtB, today, '23:00', '23:30', 1500, { apply_pricing: false });
    await slot(otherOwner, otherCourt, today, '22:00', '23:00');

    const res = await request(app).get('/api/owner/dashboard').set(as(owner));
    expect(res.status).toBe(200);
    expect(res.body.stats).toMatchObject({ revenueToday: 3000, bookingsToday: 1, bookedSlotsToday: 1, bookableSlotsToday: 2, occupancyToday: 50 });
    expect(res.body.todaysBookings.items[0]).toMatchObject({ customerName: 'Sana Player', courtName: 'Court B', amount: 3000, status: 'confirmed' });
    expect(res.body.recentActivity.map((a: { type: string }) => a.type)).toEqual(expect.arrayContaining(['booking_created', 'booking_confirmed', 'payment_received']));
    expect(res.body.bookingTrend['7d']).toHaveLength(7);
    expect(res.body.revenue.at(-1)).toMatchObject({ revenue: 3000 });

    const other = await request(app).get('/api/owner/dashboard').set(as(otherOwner));
    expect(other.body.stats).toMatchObject({ revenueToday: 0, bookingsToday: 0, bookableSlotsToday: 1 });
    expect((await request(app).get('/api/owner/dashboard').set(as(player))).status).toBe(403);
  });

  it('analytics: owners see their facilities, admins the platform and user activity', async () => {
    const from = await day(-1);
    const to = await day(3);
    const mine = await request(app).get('/api/analytics').set(as(owner)).query({ from, to });
    expect(mine.status).toBe(200);
    expect(mine.body.kpis.totalBookings).toBe(2);
    expect(mine.body.kpis.revenue).toBe(3000 + 3750);
    expect(mine.body.courts.map((c: { name: string }) => c.name).sort()).toEqual(['Court A', 'Court B']);
    expect(mine.body.sports[0]).toMatchObject({ name: 'Futsal', bookings: 2, share: 100 });
    expect(mine.body.customers.topPlayers[0]).toMatchObject({ name: 'Sana Player', bookings: 2 });
    expect(mine.body.trend).toHaveLength(5);
    expect(mine.body.userActivity).toBeUndefined();

    const one = await request(app).get('/api/analytics').set(as(owner)).query({ from, to, court_id: courtA });
    expect(one.body.kpis.totalBookings).toBe(1);
    const notMine = await request(app).get('/api/analytics').set(as(owner)).query({ from, to, ground_id: otherFacilityId });
    expect(notMine.body.kpis.totalBookings).toBe(0);
    expect(notMine.body.courts).toHaveLength(0);

    const platform = await request(app).get('/api/analytics').set(as(admin)).query({ from, to });
    expect(platform.body.kpis.totalBookings).toBeGreaterThanOrEqual(2);
    expect(platform.body.courts.length).toBeGreaterThanOrEqual(3);
    expect(platform.body.userActivity.newUsers).toBeGreaterThanOrEqual(4);
    expect(platform.body.userActivity.signIns).toBeGreaterThanOrEqual(4);
    expect(platform.body.userActivity.trend).toHaveLength(5);

    expect((await request(app).get('/api/analytics').set(as(owner)).query({ from: to, to: from })).status).toBe(400);
    expect((await request(app).get('/api/analytics').set(as(owner)).query({ from: '2025-01-01', to: '2026-12-31' })).status).toBe(400);
    expect((await request(app).get('/api/analytics').set(as(player)).query({ from, to })).status).toBe(403);
  });
});

// ------------------------------------------------------------------ reports
describe('reports', () => {
  it('downloads CSV and PDF, scoped like analytics', async () => {
    const from = await day(-1);
    const to = await day(3);
    const csv = await request(app).get('/api/reports/bookings').set(as(owner)).query({ from, to, format: 'csv' });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="matchify-bookings-.*\.csv"/);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Reference,Date,Time,Facility,Court,Sport,Player,Phone,Status/);
    expect(lines).toHaveLength(3);
    expect(csv.text).not.toMatch(/Elsewhere Courts/);

    const pdf = await request(app).get('/api/reports/revenue').set(as(owner)).query({ from, to, format: 'pdf' }).buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const json = await request(app).get('/api/reports/revenue').set(as(owner)).query({ from, to });
    expect(json.body.summary).toEqual(expect.arrayContaining([{ label: 'Collected', value: 'PKR 6,750' }]));
    expect(json.body.sections.map((s: { title: string }) => s.title)).toEqual(['By day', 'By payment method']);

    const analytics = await request(app).get('/api/reports/analytics').set(as(owner)).query({ from, to, format: 'csv' });
    expect(analytics.text).toMatch(/Courts/);
    const tournaments = await request(app).get('/api/reports/tournaments').set(as(owner)).query({ from, to });
    expect(tournaments.status).toBe(200);
  });

  it('keeps spreadsheet formulas out of CSV cells', async () => {
    const evil = await register(uniqueUser({ full_name: '=HYPERLINK Evil' }));
    const s = (await slot(owner, courtB, d2, '08:00', '09:00', 3000, { apply_pricing: false })).body;
    await request(app).post('/api/wallet/topup').set(as(evil)).send({ amount: 5000, idempotency_key: randomUUID() });
    expect((await book(evil, s.id)).status).toBe(201);
    const csv = await request(app).get('/api/reports/bookings').set(as(owner)).query({ from: d2, to: d2, format: 'csv' });
    expect(csv.text).toMatch(/,'=HYPERLINK Evil,/);
  });

  it('user activity is for admins only; unknown reports are refused', async () => {
    const from = await day(-1);
    const to = await day(3);
    expect((await request(app).get('/api/reports/users').set(as(owner)).query({ from, to })).status).toBe(403);
    const users = await request(app).get('/api/reports/users').set(as(admin)).query({ from, to, format: 'csv' });
    expect(users.status).toBe(200);
    expect(users.text).toMatch(/Sana Player/);
    expect((await request(app).get('/api/reports/secrets').set(as(admin)).query({ from, to })).status).toBe(400);
  });
});

// ------------------------------------------------------------------ admin users
describe('admin users', () => {
  it('lists, filters and searches users', async () => {
    const all = await request(app).get('/api/admin/users').set(as(admin)).query({ search: 'Sana Player' });
    expect(all.status).toBe(200);
    expect(all.body.data[0]).toMatchObject({ fullName: 'Sana Player', role: 'player', status: 'active', bookingsCount: 2 });
    expect(all.body.data[0].reliabilityScore).toBeGreaterThan(0);
    expect(all.body.data[0].lastActiveAt).toBeTruthy();
    const owners = await request(app).get('/api/admin/users').set(as(admin)).query({ role: 'ground_owner', pageSize: 500 });
    expect(owners.body.data.every((u: { role: string }) => u.role === 'ground_owner')).toBe(true);
    expect((await request(app).get('/api/admin/users').set(as(owner))).status).toBe(403);

    const overview = await request(app).get('/api/admin/overview').set(as(admin));
    expect(overview.body.stats.totalUsers).toBeGreaterThanOrEqual(5);
    expect(overview.body.stats.totalFacilities).toBeGreaterThanOrEqual(2);
    expect(overview.body.recentUsers).toHaveLength(5);
  });

  it('suspends with a reason: signed out, sign-in refused with the reason, facilities hidden; then reinstates', async () => {
    const path = `/api/admin/users/${otherOwner.user.id}/suspension`;
    expect((await request(app).patch(path).set(as(admin)).send({ suspended: true, reason: 'x' })).status).toBe(409);
    expect((await request(app).patch(`/api/admin/users/${admin.user.id}/suspension`).set(as(admin)).send({ suspended: true, reason: 'testing it' })).status).toBe(403);

    const res = await request(app).patch(path).set(as(admin)).send({ suspended: true, reason: 'Repeated fake listings' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'suspended', suspension: { reason: 'Repeated fake listings' } });
    expect(mail.some((m) => m.to === otherOwner.email && /suspended/.test(m.subject))).toBe(true);

    expect((await request(app).get('/api/grounds').set(as(otherOwner))).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: otherOwner.email, password: otherOwner.password });
    expect(login.status).toBe(403);
    expect(login.body.message).toMatch(/suspended: Repeated fake listings/);
    const found = await request(app).get('/api/facilities').query({ search: 'Elsewhere Courts' });
    expect(found.body.data).toHaveLength(0);
    expect((await request(app).get('/api/admin/users').set(as(admin)).query({ status: 'suspended' })).body.data.map((u: { id: string }) => u.id)).toContain(otherOwner.user.id);

    expect((await request(app).patch(path).set(as(admin)).send({ suspended: true, reason: 'again please' })).status).toBe(409);
    const back = await request(app).patch(path).set(as(admin)).send({ suspended: false });
    expect(back.body.status).toBe('active');
    const again = await request(app).post('/api/auth/login').send({ email: otherOwner.email, password: otherOwner.password });
    expect(again.status).toBe(200);
    otherOwner = { ...otherOwner, token: again.body.token };
    expect((await request(app).get('/api/facilities').query({ search: 'Elsewhere Courts' })).body.data).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ staff
describe('facility staff', () => {
  let staff: { token: string; id: string; email: string };

  it('owner adds a new staff member, who sets a password from the emailed link', async () => {
    const email = `desk.${Date.now()}@matchify.test`;
    const bad = await request(app).post('/api/staff').set(as(owner)).send({ fullName: 'Desk Person', email, phone: '0301 1234567', facilityIds: [otherFacilityId] });
    expect(bad.status).toBe(400);
    const taken = await request(app).post('/api/staff').set(as(owner)).send({ fullName: 'Sana', email: player.email, phone: '0301 1234568', facilityIds: [facilityId] });
    expect(taken.status).toBe(409);

    const res = await request(app).post('/api/staff').set(as(owner)).send({ fullName: 'Bilal Desk', email, phone: '0301 7654321', facilityIds: [facilityId] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ fullName: 'Bilal Desk', status: 'invited', facilities: [{ id: facilityId, name: 'Reports Arena' }] });
    const invite = mail.find((m) => m.to === email);
    expect(invite?.text).toMatch(/reset-password\?token=.*&invite=1/);
    const token = decodeURIComponent(/token=([^&\s]+)/.exec(invite!.text)![1]!);

    expect((await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'Desk#Pass2026' })).status).toBe(200);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'Desk#Pass2026' });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('facility_staff');
    staff = { token: login.body.token, id: res.body.id, email };
    expect((await request(app).get('/api/staff').set(as(owner))).body[0]).toMatchObject({ id: staff.id, status: 'active' });
    expect((await request(app).get('/api/staff').set(as(otherOwner))).body).toHaveLength(0);
  });

  it('staff work the desk at their facility only, without money or settings', async () => {
    const facilities = await request(app).get('/api/grounds').set(as(staff));
    expect(facilities.body.map((f: { id: string }) => f.id)).toEqual([facilityId]);
    expect((await request(app).get(`/api/grounds/${otherFacilityId}`).set(as(staff))).status).toBe(404);
    const slots = await request(app).get('/api/slots').set(as(staff)).query({ date: d2 });
    expect(slots.body.length).toBeGreaterThan(0);

    // A new cash booking: staff are told, confirm it and take the money at the desk.
    const s = (await slot(owner, courtA, d2, '12:00', '13:00', 3000, { apply_pricing: false })).body;
    const b = (await book(player, s.id, 'cash')).body.booking;
    const notes = await request(app).get('/api/notifications').set(as(staff));
    expect(notes.body.data?.[0] ?? notes.body[0]).toMatchObject({ title: 'New booking received' });

    const list = await request(app).get('/api/bookings').set(as(staff)).query({ pageSize: 50 });
    expect(list.body.data.some((x: { id: string }) => x.id === b.id)).toBe(true);
    expect((await request(app).patch(`/api/bookings/${b.id}/confirm`).set(as(staff))).body.status).toBe('confirmed');
    expect((await request(app).post(`/api/bookings/${b.id}/mark-paid`).set(as(staff)).send({})).body.payment.status).toBe('paid');

    const free = (await slot(owner, courtA, d2, '13:00', '14:00', 3000, { apply_pricing: false })).body;
    expect((await request(app).patch(`/api/slots/${free.id}/status`).set(as(staff)).send({ status: 'blocked' })).body.status).toBe('blocked');

    expect((await request(app).get('/api/payments').set(as(staff))).status).toBe(403);
    expect((await request(app).post('/api/slots').set(as(staff)).send({ court_id: courtA, date: d2, start_time: '06:00', end_time: '07:00', price: 1 })).status).toBe(403);
    expect((await request(app).get('/api/analytics').set(as(staff)).query({ from: d2, to: d2 })).status).toBe(403);
    expect((await request(app).get('/api/pricing/rules').set(as(staff))).status).toBe(403);
    expect((await request(app).get('/api/wallet').set(as(staff))).status).not.toBe(500);
    const dash = await request(app).get('/api/owner/dashboard').set(as(staff));
    expect(dash.status).toBe(200);
    expect(dash.body.stats.revenueToday).toBe(0);
    expect(dash.body.revenue).toEqual([]);
    expect(dash.body.limitedTo).toBe('staff');

    // Another owner's booking stays invisible.
    const elsewhere = (await slot(otherOwner, otherCourt, d2, '15:00', '16:00')).body; // the player is busy at noon
    const ob = (await book(player, elsewhere.id)).body.booking;
    expect((await request(app).get(`/api/bookings/${ob.id}`).set(as(staff))).status).toBe(404);
    expect((await request(app).patch(`/api/bookings/${ob.id}/confirm`).set(as(staff))).status).toBe(404);
  });

  it('owner changes and removes staff; removal applies at once', async () => {
    const second = await facility(owner, 'Reports Annex');
    const moved = await request(app).put(`/api/staff/${staff.id}`).set(as(owner)).send({ facilityIds: [second] });
    expect(moved.body.facilities).toEqual([{ id: second, name: 'Reports Annex' }]);
    expect((await request(app).get('/api/grounds').set(as(staff))).body.map((f: { id: string }) => f.id)).toEqual([second]);

    expect((await request(app).delete(`/api/staff/${staff.id}`).set(as(otherOwner))).status).toBe(404);
    expect((await request(app).delete(`/api/staff/${staff.id}`).set(as(owner))).status).toBe(200);
    expect((await request(app).get('/api/grounds').set(as(staff))).status).toBe(401);
    expect((await request(app).get('/api/staff').set(as(owner))).body).toHaveLength(0);
  });
});
