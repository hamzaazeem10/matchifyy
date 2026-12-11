/*
 * Demand insights for a venue owner (Phase 6), from the venue's own past slots: which recurring day-and-hour windows are
 * consistently full or consistently empty, how each sport fills compared with other venues in the same city, how much
 * history there is, and how well "the same weekday and hour in recent weeks" predicts the next two weeks.
 *
 * Registered Matchify venues only (discovered OpenStreetMap places have no bookings). Read-only: nothing here changes
 * prices, slots or bookings. The forecast itself is GET /ai/demand (ai/predictions.ts, the AI service's model).
 */
import { pool, type Queryable } from '../db.js';
import { parseLocation } from '../venues/discovery.js';

const HISTORY_DAYS = 56; // 8 weeks
const TEST_DAYS = 14; // backtest: the newest 2 weeks, predicted from the 6 before
const MIN_WINDOW_SLOTS = 3; // a window must have been offered at least 3 times to call it a pattern
const MIN_AREA_VENUES = 3; // area figures only when they pool at least 3 other venues (no single competitor exposed)

export type Sufficiency = 'none' | 'insufficient' | 'limited' | 'good';
const DAY = ['', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

interface SlotRow {
  slot_date: string;
  dow: number;
  hour: number;
  sport: string;
  booked: boolean;
  age_days: number; // days before today
}

export interface Window {
  dow: number;
  hour: number;
  label: string;
  offered: number;
  booked: number;
  fillRate: number;
}

export interface Backtest {
  status: 'evaluated' | 'insufficient_data';
  method: string;
  testDays: number;
  testSlots: number;
  /** Mean squared error of each slot's booking probability (lower is better). */
  brier?: { patterns: number; baseline: number };
  /** Mean absolute error of bookings per day (lower is better). */
  dailyMae?: { patterns: number; baseline: number };
  beatsBaseline?: boolean;
  reason?: string;
}

export interface DemandInsights {
  facilityId: string;
  sufficiency: { level: Sufficiency; pastSlots: number; daysOfHistory: number; note: string };
  overallFillRate: number | null;
  busiest: Window[];
  underused: Window[];
  bySport: { sport: string; offered: number; booked: number; fillRate: number; area: { venues: number; fillRate: number } | null }[];
  backtest: Backtest;
  limitations: string[];
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export function sufficiencyOf(pastSlots: number, days: number): { level: Sufficiency; note: string } {
  if (pastSlots === 0) return { level: 'none', note: 'No past slots yet: insights appear once slots have been offered and the dates have passed.' };
  if (pastSlots < 40 || days < 14) return { level: 'insufficient', note: `Only ${pastSlots} past slots over ${days} days: too little to call anything a pattern yet.` };
  if (pastSlots < 150 || days < 28) return { level: 'limited', note: `${pastSlots} past slots over ${days} days: early patterns, worth checking again in a few weeks.` };
  return { level: 'good', note: `${pastSlots} past slots over ${days} days.` };
}

function windowsOf(rows: SlotRow[]): Window[] {
  const m = new Map<string, Window>();
  for (const r of rows) {
    const k = `${r.dow}|${r.hour}`;
    const w = m.get(k) ?? { dow: r.dow, hour: r.hour, label: `${DAY[r.dow]} ${hourLabel(r.hour)}`, offered: 0, booked: 0, fillRate: 0 };
    w.offered++;
    if (r.booked) w.booked++;
    m.set(k, w);
  }
  return [...m.values()].map((w) => ({ ...w, fillRate: round(w.booked / w.offered) }));
}

/**
 * Time-based backtest of the pattern method: each slot in the newest TEST_DAYS is predicted from slots strictly before
 * that period only (its weekday-and-hour fill rate, smoothed towards the venue's overall rate as if from 2 slots), and
 * compared with the baseline "every slot fills at the venue's overall rate".
 */
export function backtest(rows: SlotRow[]): Backtest {
  const method = 'same weekday and hour in the 6 weeks before, vs the venue’s overall fill rate';
  const train = rows.filter((r) => r.age_days > TEST_DAYS);
  const test = rows.filter((r) => r.age_days <= TEST_DAYS);
  if (train.length < 30 || test.length < 10) {
    return { status: 'insufficient_data', method, testDays: TEST_DAYS, testSlots: test.length, reason: `needs 30+ earlier slots and 10+ in the last ${TEST_DAYS} days; has ${train.length} and ${test.length}` };
  }
  const base = train.filter((r) => r.booked).length / train.length;
  const win = new Map(windowsOf(train).map((w) => [`${w.dow}|${w.hour}`, w]));
  const predict = (r: SlotRow) => {
    const w = win.get(`${r.dow}|${r.hour}`);
    return w ? (w.booked + 2 * base) / (w.offered + 2) : base;
  };
  let bp = 0;
  let bb = 0;
  const days = new Map<string, { actual: number; patterns: number; baseline: number }>();
  for (const r of test) {
    const y = r.booked ? 1 : 0;
    const p = predict(r);
    bp += (p - y) ** 2;
    bb += (base - y) ** 2;
    const d = days.get(r.slot_date) ?? { actual: 0, patterns: 0, baseline: 0 };
    d.actual += y;
    d.patterns += p;
    d.baseline += base;
    days.set(r.slot_date, d);
  }
  const dd = [...days.values()];
  const mae = (k: 'patterns' | 'baseline') => dd.reduce((t, d) => t + Math.abs(d[k] - d.actual), 0) / dd.length;
  const brier = { patterns: round(bp / test.length, 4), baseline: round(bb / test.length, 4) };
  const dailyMae = { patterns: round(mae('patterns'), 3), baseline: round(mae('baseline'), 3) };
  return { status: 'evaluated', method, testDays: TEST_DAYS, testSlots: test.length, brier, dailyMae, beatsBaseline: brier.patterns < brier.baseline };
}

export async function demandInsights(groundId: string, db: Queryable = pool): Promise<DemandInsights> {
  // Past, offered slots (blocked ones weren't for sale); "booked" = a booking that wasn't cancelled or rejected.
  const { rows } = await db.query<SlotRow>(
    `SELECT s.slot_date::text AS slot_date, extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
            sp.sport_name AS sport, (app_now()::date - s.slot_date)::int AS age_days,
            EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id AND b.booking_status NOT IN ('Cancelled', 'Rejected')) AS booked
       FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id
      WHERE c.ground_id = $1 AND s.status <> 'Blocked'
        AND s.slot_date >= app_now()::date - $2::int AND s.slot_date < app_now()::date
      ORDER BY s.slot_date, s.start_time`,
    [groundId, HISTORY_DAYS],
  );
  const days = rows.length ? Math.max(...rows.map((r) => r.age_days)) - Math.min(...rows.map((r) => r.age_days)) + 1 : 0;
  const suff = sufficiencyOf(rows.length, days);
  const windows = windowsOf(rows).filter((w) => w.offered >= MIN_WINDOW_SLOTS);
  const patterns = suff.level === 'limited' || suff.level === 'good';

  // By sport: this venue vs other approved venues in the same city (pooled; only with enough venues to stay anonymous).
  const { rows: g } = await db.query<{ city: string }>('SELECT city FROM grounds WHERE ground_id = $1', [groundId]);
  const region = g[0] ? parseLocation(g[0].city).region : null;
  const { rows: area } = region
    ? await db.query<{ sport: string; venues: number; offered: number; booked: number }>(
        `SELECT sp.sport_name AS sport, count(DISTINCT g.ground_id)::int AS venues, count(*)::int AS offered,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id AND b.booking_status NOT IN ('Cancelled', 'Rejected')))::int AS booked
           FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id JOIN sports sp ON sp.sport_id = c.sport_id
          WHERE g.ground_id <> $1 AND g.approval_status = 'approved' AND g.is_active AND s.status <> 'Blocked'
            AND s.slot_date >= app_now()::date - $2::int AND s.slot_date < app_now()::date
            AND (CASE WHEN position(',' IN g.city) > 0 THEN trim(split_part(g.city, ',', -1)) ELSE trim(g.city) END) ILIKE $3
          GROUP BY sp.sport_name`,
        [groundId, HISTORY_DAYS, region],
      )
    : { rows: [] };
  const sports = new Map<string, { offered: number; booked: number }>();
  for (const r of rows) {
    const s = sports.get(r.sport) ?? { offered: 0, booked: 0 };
    s.offered++;
    if (r.booked) s.booked++;
    sports.set(r.sport, s);
  }
  const bySport = [...sports.entries()]
    .map(([sport, s]) => {
      const a = area.find((x) => x.sport === sport);
      return {
        sport,
        offered: s.offered,
        booked: s.booked,
        fillRate: round(s.booked / s.offered),
        area: a && a.venues >= MIN_AREA_VENUES && a.offered > 0 ? { venues: a.venues, fillRate: round(a.booked / a.offered) } : null,
      };
    })
    .sort((a, b) => b.offered - a.offered);

  const limitations = [
    'Based only on this venue’s own past slots in the last 8 weeks; holidays, weather and events aren’t known to it.',
    'A pattern needs the same weekday and hour offered at least 3 times.',
    ...(bySport.some((s) => s.area === null) ? ['City comparison is shown only when at least 3 other venues offer that sport, so no single venue can be identified.'] : []),
    'Suggestions only: nothing here changes your prices, slots or bookings.',
  ];

  return {
    facilityId: groundId,
    sufficiency: { level: suff.level, pastSlots: rows.length, daysOfHistory: days, note: suff.note },
    overallFillRate: rows.length ? round(rows.filter((r) => r.booked).length / rows.length) : null,
    busiest: patterns ? windows.filter((w) => w.fillRate >= 0.75).sort((a, b) => b.fillRate - a.fillRate || b.offered - a.offered).slice(0, 5) : [],
    underused: patterns ? windows.filter((w) => w.fillRate <= 0.25).sort((a, b) => a.fillRate - b.fillRate || b.offered - a.offered).slice(0, 5) : [],
    bySport,
    backtest: backtest(rows),
    limitations,
  };
}
