import { pool, type Queryable } from '../db.js';
import { aiAvailable, aiCall } from './client.js';
import { liveBooking } from '../bookings/eligibility.js';
import { policies } from '../admin/policies.js';

/*
 * No-show risk and demand forecasts, from the AI service, with rule-based stand-ins when it's unavailable.
 * No-show scores are stored on the booking (fresh for 30 minutes) so lists and reminders don't call the model each time.
 */

/** Defaults; the values in force are in admin/policies.ts (an admin can change them). */
export const REMINDER_THRESHOLD = 0.5;
export const OWNER_ALERT_THRESHOLD = 0.6;
const FRESH_MINUTES = 30;

export interface NoShowScore {
  bookingId: string;
  /** null when the player has no attendance record yet: no estimate rather than a guess. */
  probability: number | null;
  level: 'Low' | 'Medium' | 'High' | 'Unknown';
  reasons: string[];
  source: 'model' | 'estimate';
}

/** The reason given (and stored) for a player with no marked sessions yet. */
export const NO_HISTORY = 'no attendance record yet';

// 'High' follows the owner-alert threshold an admin set in Policies (defaults to OWNER_ALERT_THRESHOLD).
const levelOf = (p: number | null): NoShowScore['level'] => (p === null ? 'Unknown' : p >= policies().noShow.ownerAlertAt ? 'High' : p >= 0.4 ? 'Medium' : 'Low');

/**
 * Without the model: from the player's recorded attendance, payment and how late the booking was made (the model's
 * strongest signals). A player with nothing marked yet gets "Unknown": having no history isn't evidence of risk.
 */
async function estimate(ids: string[], db: Queryable): Promise<NoShowScore[]> {
  const { rows } = await db.query<{ booking_id: string; attended: number; no_shows: number; prepaid: boolean; lead_hours: number }>(
    `SELECT b.booking_id, rb.attended, rb.no_shows,
            EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.payment_status = 'Paid') AS prepaid,
            extract(epoch FROM ((s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi') - (b.booked_at AT TIME ZONE 'UTC')) / 3600.0 AS lead_hours
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id CROSS JOIN LATERAL reliability_breakdown(b.user_id) rb
      WHERE b.booking_id = ANY($1::bigint[])`,
    [ids],
  );
  return rows.map((r) => {
    const marked = r.attended + r.no_shows;
    if (marked === 0) return { bookingId: r.booking_id, probability: null, level: 'Unknown' as const, reasons: [NO_HISTORY], source: 'estimate' as const };
    // Their own no-show rate, pulled towards a typical 10% as if from 2 sessions, so one miss isn't treated as a habit
    // while a clear record (4 of 5 missed) still counts.
    const rate = (r.no_shows + 0.2) / (marked + 2);
    let p = 0.05 + rate * 0.85 + (r.prepaid ? 0 : 0.08) + (r.lead_hours < 3 ? 0.05 : 0);
    p = Math.max(0.02, Math.min(0.9, p)); // never certain either way
    const reasons = [
      ...(r.no_shows > 0 ? [`missed ${r.no_shows} of ${marked} recorded sessions`] : []),
      ...(!r.prepaid ? ['not paid in advance'] : []),
      ...(r.lead_hours < 3 ? ['booked in the last 3 hours'] : []),
    ];
    return { bookingId: r.booking_id, probability: Math.round(p * 1000) / 1000, level: levelOf(p), reasons, source: 'estimate' as const };
  });
}

/**
 * Scores bookings, reusing stored scores that are still fresh. Estimates are stored too (reminders and owner alerts work
 * while the AI service is down) but are replaced by the model's score as soon as it's back.
 */
export async function scoreBookings(ids: string[], db: Queryable = pool, force = false): Promise<Map<string, NoShowScore>> {
  const out = new Map<string, NoShowScore>();
  if (!ids.length) return out;
  const { rows } = await db.query<{ booking_id: string; no_show_risk: string | null; no_show_reasons: string[] | null; no_show_source: 'model' | 'estimate' | null; fresh: boolean }>(
    `SELECT booking_id, no_show_risk, no_show_reasons, no_show_source, coalesce(no_show_scored_at > now() - make_interval(mins => $2), false) AS fresh
       FROM bookings WHERE booking_id = ANY($1::bigint[])`,
    [ids, FRESH_MINUTES],
  );
  const stale: string[] = [];
  for (const r of rows) {
    const scored = r.no_show_risk !== null || (r.no_show_reasons ?? []).includes(NO_HISTORY);
    const usable = r.fresh && scored && (r.no_show_source === 'model' || !aiAvailable());
    if (!force && usable) {
      const p = r.no_show_risk === null ? null : Number(r.no_show_risk);
      out.set(r.booking_id, { bookingId: r.booking_id, probability: p, level: levelOf(p), reasons: r.no_show_reasons ?? [], source: r.no_show_source ?? 'model' });
    } else stale.push(r.booking_id);
  }
  if (!stale.length) return out;
  const ai = await aiCall<{ predictions: { booking_id: string; probability: number | null; reasons: string[] }[] }>('/predict/no-show', { booking_ids: stale.slice(0, 500) });
  const scored: NoShowScore[] = ai
    ? ai.predictions.map((p) => ({ bookingId: p.booking_id, probability: p.probability, level: levelOf(p.probability), reasons: p.reasons, source: 'model' as const }))
    : await estimate(stale, db);
  for (const s of scored) {
    out.set(s.bookingId, s);
    await db.query('UPDATE bookings SET no_show_risk = $2, no_show_reasons = $3, no_show_source = $4, no_show_scored_at = now() WHERE booking_id = $1', [s.bookingId, s.probability, s.reasons, s.source]);
  }
  return out;
}

// ------------------------------------------------------------------ demand
export interface DemandForecast {
  facilityId: string;
  source: 'model' | 'history';
  daily: { date: string; expectedBookings: number; booked: number; slots: number }[];
  heatmap: { dow: number; hour: number; score: number }[];
  typicalPerDay: number;
  surgeTomorrow: boolean;
  expectedTomorrow: number;
}

interface AiFacility {
  daily: { date: string; expected_bookings: number; booked: number; slots: number }[];
  heatmap: { dow: number; hour: number; score: number }[];
  typical_per_day: number;
  surge_tomorrow: boolean;
  expected_tomorrow: number;
}

/** Without the model: each day-and-hour's booking rate over the last 8 weeks. */
async function historyForecast(groundIds: string[], days: number, db: Queryable): Promise<DemandForecast[]> {
  const { rows: heat } = await db.query<{ ground_id: string; dow: number; hour: number; score: number }>(
    `SELECT c.ground_id, extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
            avg((EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id AND ${liveBooking('b')}))::int)::float AS score
       FROM slots s JOIN courts c ON c.court_id = s.court_id
      WHERE c.ground_id = ANY($1::bigint[]) AND s.slot_date BETWEEN app_now()::date - 56 AND app_now()::date - 1 AND s.status <> 'Blocked'
      GROUP BY 1, 2, 3`,
    [groundIds],
  );
  const { rows: daily } = await db.query<{ ground_id: string; date: string; booked: number; slots: number; dow: number }>(
    `SELECT c.ground_id, s.slot_date::text AS date, extract(isodow FROM s.slot_date)::int AS dow,
            count(*) FILTER (WHERE s.status = 'Booked')::int AS booked, count(*)::int AS slots
       FROM slots s JOIN courts c ON c.court_id = s.court_id
      WHERE c.ground_id = ANY($1::bigint[]) AND s.slot_date BETWEEN app_now()::date AND app_now()::date + $2::int AND s.status <> 'Blocked'
      GROUP BY 1, 2, 3 ORDER BY 2`,
    [groundIds, days],
  );
  const { rows: typical } = await db.query<{ ground_id: string; per_day: number }>(
    `SELECT c.ground_id, count(*)::float / 56 AS per_day FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
      WHERE c.ground_id = ANY($1::bigint[]) AND ${liveBooking('b')} AND s.slot_date BETWEEN app_now()::date - 56 AND app_now()::date - 1
      GROUP BY 1`,
    [groundIds],
  );
  const { rows: tm } = await db.query<{ d: string }>(`SELECT (app_now()::date + 1)::text AS d`);
  return groundIds.map((g) => {
    const h = heat.filter((x) => x.ground_id === g);
    const rate = (dow: number) => {
      const xs = h.filter((x) => x.dow === dow);
      return xs.length ? xs.reduce((t, x) => t + x.score, 0) / xs.length : 0;
    };
    const d = daily.filter((x) => x.ground_id === g).map((x) => ({ date: x.date, booked: x.booked, slots: x.slots, expectedBookings: Math.round((x.booked + (x.slots - x.booked) * rate(x.dow)) * 10) / 10 }));
    const usual = typical.find((x) => x.ground_id === g)?.per_day ?? 0;
    const tomorrow = d.find((x) => x.date === tm[0]!.d)?.expectedBookings ?? 0;
    return {
      facilityId: g,
      source: 'history' as const,
      daily: d,
      heatmap: h.map((x) => ({ dow: x.dow, hour: x.hour, score: Math.round(x.score * 1000) / 1000 })),
      typicalPerDay: Math.round(usual * 10) / 10,
      surgeTomorrow: usual > 0 && tomorrow >= Math.max(3, 1.3 * usual),
      expectedTomorrow: tomorrow,
    };
  });
}

export async function demandFor(groundIds: string[], days = 7, db: Queryable = pool): Promise<DemandForecast[]> {
  if (!groundIds.length) return [];
  const ai = await aiCall<{ facilities: Record<string, AiFacility> }>('/predict/demand', { ground_ids: groundIds, days }, { timeoutMs: 8000 });
  if (ai) {
    const fallback = await historyForecast(groundIds.filter((g) => !ai.facilities[g]), days, db);
    return [
      ...Object.entries(ai.facilities).map(([g, f]) => ({
        facilityId: g,
        source: 'model' as const,
        daily: f.daily.map((x) => ({ date: x.date, expectedBookings: x.expected_bookings, booked: x.booked, slots: x.slots })),
        heatmap: f.heatmap,
        typicalPerDay: f.typical_per_day,
        surgeTomorrow: f.surge_tomorrow,
        expectedTomorrow: f.expected_tomorrow,
      })),
      ...fallback,
    ];
  }
  return historyForecast(groundIds, days, db);
}
