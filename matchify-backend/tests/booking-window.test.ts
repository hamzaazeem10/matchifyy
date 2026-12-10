import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPEN_SLOTS } from '../src/ai/suggestions.js';
import { availability, slotBookable } from '../src/assistant/retrieval.js';
import { WITHIN_WINDOW_SQL } from '../src/bookings/eligibility.js';
import { DEFAULT_SETTINGS } from '../src/bookings/settings.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

/*
 * One advance-booking window for the whole backend. The default lives in DEFAULT_SETTINGS (bookings/settings.ts) and
 * the condition in WITHIN_WINDOW_SQL (bookings/eligibility.ts). These tests make sure booking, Discover, AI slot
 * suggestions and the chat assistant agree at the edge of the window, with the default and with an owner's own setting,
 * and that nothing writes its own copy of the number.
 */
afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const DEFAULT = DEFAULT_SETTINGS.advanceBookingDays;

const srcFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? srcFiles(p) : p.endsWith('.ts') ? [p] : [];
  });

describe('one source for the advance-booking window', () => {
  it('no module writes its own window condition or default', () => {
    const root = join(__dirname, '..', 'src');
    const offenders = srcFiles(root).filter((f) => {
      const code = readFileSync(f, 'utf8');
      const own = /advance_booking_days\s*,\s*\d/.test(code); // coalesce(obs.advance_booking_days, 30)
      const condition = /coalesce\(\s*obs\.advance_booking_days/.test(code) && !f.endsWith(join('bookings', 'eligibility.ts'));
      return own || condition;
    });
    expect(offenders).toEqual([]);
    expect(WITHIN_WINDOW_SQL).toContain(`coalesce(obs.advance_booking_days, ${DEFAULT})`);
  });

  it('the database column default matches the shared default', async () => {
    const { rows } = await pool.query<{ d: string }>(
      `SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'owner_booking_settings' AND column_name = 'advance_booking_days'`,
    );
    expect(Number(rows[0]!.d)).toBe(DEFAULT);
  });
});

describe('booking, Discover, AI suggestions and the assistant agree at the edge of the window', () => {
  let owner: Session;
  let player: Session;
  let venue: string;
  let court: string;
  const day: Record<number, string> = {};
  const slotOn: Record<number, string> = {};

  const dayN = async (n: number) => (await pool.query<{ d: string }>(`SELECT to_char((app_now() + make_interval(days => $1))::date, 'YYYY-MM-DD') AS d`, [n])).rows[0]!.d;
  const setWindow = (days: number) =>
    request(app).put('/api/owners/me/booking-settings').set(as(owner))
      .send({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: days, defaultSlotMinutes: 60 });

  /** What each module says about one slot. */
  async function views(n: number) {
    const id = slotOn[n]!;
    const date = day[n]!;
    const discover = (await request(app).get(`/api/facilities/${venue}/availability`).query({ date })).body as { slots: { id: string }[] }[];
    const assistant = await availability(pool, { from: date, to: date, groundId: venue, limit: 50 });
    const ai = await pool.query<{ slot_id: string }>(`${OPEN_SLOTS} AND g.ground_id = $1`, [venue]);
    return {
      discover: discover.some((c) => c.slots.some((s) => s.id === id)),
      assistant: assistant.slots.some((s) => s.slotId === id),
      suggestions: ai.rows.some((r) => String(r.slot_id) === id),
      eligible: await slotBookable(pool, id),
    };
  }
  const shown = { discover: true, assistant: true, suggestions: true, eligible: true };
  const hidden = { discover: false, assistant: false, suggestions: false, eligible: false };
  const tryBook = (n: number) =>
    request(app).post('/api/bookings').set(as(player)).send({ slot_id: slotOn[n], payment_method: 'cash', idempotency_key: randomUUID() });

  beforeAll(async () => {
    owner = await register(uniqueUser({ role: 'ground_owner' }));
    player = await register(uniqueUser());
    const g = await request(app).post('/api/grounds').set(as(owner)).send({
      name: `Edge Courts ${randomUUID().slice(0, 6)}`, description: '', address: 'Street 3', city: 'I-8, Islamabad', phone: '051 3330000',
      email: 'edge@courts.pk', sportIds: ['sport_futsal'], status: 'active',
    });
    venue = g.body.id;
    court = (await request(app).post('/api/courts').set(as(owner)).send({
      facilityId: venue, name: 'Court 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active',
    })).body.id;
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [venue]);
    for (const n of [2, 3, DEFAULT, DEFAULT + 1]) {
      day[n] = await dayN(n);
      const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: court, date: day[n], start_time: '18:00', end_time: '19:00', price: 2000 });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      slotOn[n] = s.body.id;
    }
  });

  it(`with no settings of the owner's own, the shared default (${DEFAULT} days) applies everywhere`, async () => {
    expect((await pool.query('SELECT 1 FROM owner_booking_settings WHERE owner_id = $1', [owner.user.id])).rowCount).toBe(0);
    expect(await views(DEFAULT)).toEqual(shown);
    expect(await views(DEFAULT + 1)).toEqual(hidden);
    const refused = await tryBook(DEFAULT + 1);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toMatch(new RegExp(`up to ${DEFAULT} days ahead`));
  });

  it('an owner’s own window overrides the default, in every module', async () => {
    expect((await setWindow(2)).status).toBe(200);
    expect(await views(2)).toEqual(shown);
    expect(await views(3)).toEqual(hidden);
    expect(await views(DEFAULT)).toEqual(hidden);
    expect((await tryBook(3)).status).toBe(422);

    // A longer window than the default works the same way.
    expect((await setWindow(DEFAULT + 5)).status).toBe(200);
    expect(await views(DEFAULT + 1)).toEqual(shown);
  });

  it('a slot every module shows can be booked', async () => {
    const res = await tryBook(DEFAULT + 1);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await views(DEFAULT + 1)).toEqual(hidden);
  });
});
