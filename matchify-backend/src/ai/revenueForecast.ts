/*
 * Revenue forecast for one venue (proposal 2.4 "revenue forecasting tools"), built on the demand forecast:
 *
 *   confirmed  = what bookings already made for the coming days are worth (their booking amounts)
 *   expected   = confirmed + for each still-open slot, its chance of being booked × its price
 *   range      = confirmed (nothing else sells) .. confirmed + every open slot's price (everything sells)
 *
 * The chance per open slot comes from the demand forecast: its expected bookings for the day (the AI model, or the
 * history fallback) minus what's already booked, spread over the open slots in proportion to how often that weekday
 * and hour was booked before (the forecast's heat map), never above 1. It is gross booking value at slot prices, not
 * money collected: payments, refunds and no-shows are not in it.
 *
 * A backtest says how much to trust it: the newest 2 weeks of past slots are predicted from the 6 weeks before (same
 * weekday and hour) and compared with what those bookings were actually worth. Read-only; changes no prices.
 */
import { pool, type Queryable } from '../db.js';
import { demandFor } from './predictions.js';
import { liveBooking } from '../bookings/eligibility.js';

const TEST_DAYS = 14;
const TRAIN_DAYS = 42;
const MIN_TRAIN_SLOTS = 50;
const MIN_TEST_DAYS = 7;

export interface RevenueDay {
  date: string;
  confirmed: number;
  expected: number;
  low: number;
  high: number;
  openSlots: number;
  bookedSlots: number;
}

export interface RevenueBacktest {
  status: 'evaluated' | 'insufficient_data';
  method: string;
  testDays: number;
  predicted?: number;
  actual?: number;
  /** Sum of |predicted − actual| per day over the sum of actual (weighted absolute percentage error). */
  dailyError?: number | null;
  reason?: string;
}

export interface RevenueForecast {
  facilityId: string;
  source: 'model' | 'history';
  days: RevenueDay[];
  total: { confirmed: number; expected: number; low: number; high: number };
  /** Average booking value per day over the last 8 weeks, for comparison. */
  typicalPerDay: number | null;
  backtest: RevenueBacktest;
  limitations: string[];
}

interface SlotRow {
  date: string;
  dow: number;
  hour: number;
  price: number;
  booked: boolean;
  amount: number;
}

const money = (n: number) => Math.round(n);

/** Spreads `extra` expected bookings over open slots by weight, each chance capped at 1. */
export function spread(weights: number[], extra: number): number[] {
  const n = weights.length;
  if (!n || extra <= 0) return weights.map(() => 0);
  if (extra >= n) return weights.map(() => 1);
  const w = weights.some((x) => x > 0) ? weights.map((x) => Math.max(0, x)) : weights.map(() => 1);
  const p = w.map(() => 0);
  let left = extra;
  let free = w.map((_, i) => i);
  // Water-filling: give proportionally, cap at 1, hand what was cut off to the rest.
  for (let round = 0; round < n && left > 1e-9 && free.length; round++) {
    const sum = free.reduce((t, i) => t + w[i]!, 0);
    if (sum <= 0) {
      free.forEach((i) => (p[i] = Math.min(1, p[i]! + left / free.length)));
      break;
    }
    const k = left / sum;
    let spill = 0;
    const next: number[] = [];
    for (const i of free) {
      const want = p[i]! + w[i]! * k;
      if (want >= 1) {
        spill += want - 1;
        p[i] = 1;
      } else {
        p[i] = want;
        next.push(i);
      }
    }
    left = spill;
    free = next;
  }
  return p;
}

export function backtestRevenue(past: (SlotRow & { age: number })[]): RevenueBacktest {
  const method = `same weekday and hour in the ${TRAIN_DAYS / 7} weeks before`;
  const train = past.filter((r) => r.age > TEST_DAYS && r.age <= TEST_DAYS + TRAIN_DAYS);
  const test = past.filter((r) => r.age >= 1 && r.age <= TEST_DAYS);
  const testDays = new Set(test.map((r) => r.date)).size;
  if (train.length < MIN_TRAIN_SLOTS || testDays < MIN_TEST_DAYS) {
    return { status: 'insufficient_data', method, testDays, reason: `needs ${MIN_TRAIN_SLOTS}+ slots in the 6 weeks before and slots on ${MIN_TEST_DAYS}+ of the last 14 days; has ${train.length} and ${testDays}` };
  }
  const rate = new Map<string, { n: number; b: number }>();
  for (const r of train) {
    const k = `${r.dow}:${r.hour}`;
    const x = rate.get(k) ?? { n: 0, b: 0 };
    x.n++;
    if (r.booked) x.b++;
    rate.set(k, x);
  }
  const overall = train.filter((r) => r.booked).length / train.length;
  const byDay = new Map<string, { p: number; a: number }>();
  for (const r of test) {
    const x = rate.get(`${r.dow}:${r.hour}`);
    const chance = x ? x.b / x.n : overall;
    const d = byDay.get(r.date) ?? { p: 0, a: 0 };
    d.p += chance * r.price;
    d.a += r.booked ? r.amount : 0;
    byDay.set(r.date, d);
  }
  const days = [...byDay.values()];
  const predicted = days.reduce((t, d) => t + d.p, 0);
  const actual = days.reduce((t, d) => t + d.a, 0);
  const err = days.reduce((t, d) => t + Math.abs(d.p - d.a), 0);
  return { status: 'evaluated', method, testDays, predicted: money(predicted), actual: money(actual), dailyError: actual > 0 ? Math.round((err / actual) * 1000) / 1000 : null };
}

const ROWS = `SELECT s.slot_date::text AS date, extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
                     s.price::float AS price, (app_now()::date - s.slot_date)::int AS age,
                     b.amount IS NOT NULL AS booked, COALESCE(b.amount, 0)::float AS amount
                FROM slots s JOIN courts c ON c.court_id = s.court_id
                LEFT JOIN LATERAL (SELECT bk.amount FROM bookings bk WHERE bk.slot_id = s.slot_id AND ${liveBooking('bk')} ORDER BY bk.booking_id DESC LIMIT 1) b ON true
               WHERE c.ground_id = $1 AND s.status <> 'Blocked' AND c.is_active IS NOT FALSE`;

export async function revenueForecast(groundId: string, days = 7, db: Queryable = pool): Promise<RevenueForecast> {
  const [demand] = await demandFor([groundId], days, db);
  const { rows: future } = await db.query<SlotRow>(`${ROWS} AND s.slot_date BETWEEN app_now()::date AND app_now()::date + $2::int ORDER BY s.slot_date, s.start_time`, [groundId, days]);
  const { rows: past } = await db.query<SlotRow & { age: number }>(`${ROWS} AND s.slot_date >= app_now()::date - 56 AND s.slot_date < app_now()::date`, [groundId]);

  const heat = new Map((demand?.heatmap ?? []).map((h) => [`${h.dow}:${h.hour}`, h.score]));
  const expectedFor = new Map((demand?.daily ?? []).map((d) => [d.date, d.expectedBookings]));
  const dates = [...new Set(future.map((r) => r.date))];
  const out: RevenueDay[] = dates.map((date) => {
    const rows = future.filter((r) => r.date === date);
    const booked = rows.filter((r) => r.booked);
    const open = rows.filter((r) => !r.booked);
    const confirmed = booked.reduce((t, r) => t + r.amount, 0);
    const extra = Math.max(0, (expectedFor.get(date) ?? booked.length) - booked.length);
    const chances = spread(open.map((r) => heat.get(`${r.dow}:${r.hour}`) ?? 0), extra);
    const expected = confirmed + open.reduce((t, r, i) => t + chances[i]! * r.price, 0);
    const high = confirmed + open.reduce((t, r) => t + r.price, 0);
    return { date, confirmed: money(confirmed), expected: money(expected), low: money(confirmed), high: money(high), openSlots: open.length, bookedSlots: booked.length };
  });
  const sum = (k: keyof Omit<RevenueDay, 'date'>) => out.reduce((t, d) => t + d[k], 0);
  const pastDays = new Set(past.map((r) => r.date)).size;
  const pastValue = past.reduce((t, r) => t + (r.booked ? r.amount : 0), 0);

  return {
    facilityId: groundId,
    source: demand?.source ?? 'history',
    days: out,
    total: { confirmed: sum('confirmed'), expected: sum('expected'), low: sum('low'), high: sum('high') },
    typicalPerDay: pastDays ? money(pastValue / 56) : null,
    backtest: backtestRevenue(past),
    limitations: [
      'Booking value at slot prices, not money collected: payments, refunds and no-shows aren’t taken off.',
      'Open slots are valued by how often that weekday and hour sold before; holidays, weather and events aren’t known.',
      'Only slots already created are counted; slots you add later aren’t in the forecast.',
      'Read-only: nothing here changes your prices or slots.',
    ],
  };
}
