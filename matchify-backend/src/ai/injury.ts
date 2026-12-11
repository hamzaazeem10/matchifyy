import { pool, type Queryable } from '../db.js';
import { liveBooking } from '../bookings/eligibility.js';

/*
 * Injury risk advisory (proposal 6.14, "Injury Risk Flagging"): a rule-based load score from how often and how hard a
 * player plays. It is a frequency proxy, not a medical assessment, and it never blocks a booking.
 *
 * Signals, over the 7 days around the session in question (bookings the player made plus matches they joined):
 *   sessions in the week (10+ is overuse) · more than 2 sessions in a day · back-to-back sessions starting within 4 hours
 *   of each other · sessions over 3 hours · less than 12 hours' recovery between sessions · sport intensity (futsal,
 *   padel, basketball, squash weigh more) · age over 35, when the player gave a date of birth.
 * Levels: 0-30 Low (nothing), 31-60 Moderate (a tip after booking), 61-80 High (a notification), 81-100 Critical (a
 * warning to acknowledge before confirming; the booking still goes ahead).
 */

export type InjuryLevel = 'Low' | 'Moderate' | 'High' | 'Critical';

export interface Session {
  start: Date; // Pakistan local time, read as if UTC (only differences matter here)
  end: Date;
  sport: string;
}

export interface InjuryRisk {
  score: number;
  level: InjuryLevel;
  signals: { code: string; text: string }[];
  week: { sessions: number; hours: number; sports: string[] };
  advice: string | null;
}

const INTENSITY: Record<string, number> = {
  futsal: 1.2, football: 1.2, padel: 1.2, basketball: 1.2, squash: 1.2, tennis: 1.1, volleyball: 1.1, hockey: 1.15,
  cricket: 1.0, badminton: 1.0, 'table tennis': 0.9,
};
const H = 3_600_000;

export const levelOf = (score: number): InjuryLevel => (score > 80 ? 'Critical' : score > 60 ? 'High' : score > 30 ? 'Moderate' : 'Low');

const ADVICE: Record<InjuryLevel, string | null> = {
  Low: null,
  Moderate: 'You’re playing a fair bit this week. Warm up properly and drink plenty of water.',
  High: 'You’ve played frequently this week. Consider a rest day.',
  Critical: 'That’s a heavy load for one week. Your body needs time to recover: please consider resting before this session.',
};

/** Pure scoring, so it can be tested without a database. `age` only counts when known. */
export function scoreSessions(all: Session[], reference: Date, age?: number | null): InjuryRisk {
  const from = reference.getTime() - 6 * 24 * H;
  const to = reference.getTime() + 24 * H;
  const week = all.filter((s) => s.start.getTime() >= from && s.start.getTime() < to).sort((a, b) => a.start.getTime() - b.start.getTime());
  const signals: { code: string; text: string }[] = [];
  let score = 0;

  const n = week.length;
  if (n > 3) score += (n - 3) * 7;
  if (n >= 10) {
    score += 15;
    signals.push({ code: 'weekly_overuse', text: `${n} sessions in a week` });
  } else if (n >= 5) {
    signals.push({ code: 'busy_week', text: `${n} sessions in a week` });
  }

  const perDay = new Map<string, number>();
  week.forEach((s) => perDay.set(s.start.toISOString().slice(0, 10), (perDay.get(s.start.toISOString().slice(0, 10)) ?? 0) + 1));
  const dayMax = Math.max(0, ...perDay.values());
  if (dayMax > 2) {
    score += 20 + (dayMax - 3) * 10;
    signals.push({ code: 'many_in_a_day', text: `${dayMax} sessions in one day` });
  }

  let backToBack = 0;
  let shortRecovery = 0;
  for (let i = 1; i < week.length; i++) {
    const prev = week[i - 1]!;
    const cur = week[i]!;
    const startGap = (cur.start.getTime() - prev.start.getTime()) / H;
    const rest = (cur.start.getTime() - prev.end.getTime()) / H;
    if (startGap <= 4) backToBack++;
    else if (rest < 12) shortRecovery++;
  }
  if (backToBack) {
    score += Math.min(30, backToBack * 15);
    signals.push({ code: 'back_to_back', text: backToBack === 1 ? 'two sessions within 4 hours' : `${backToBack} back-to-back sessions` });
  }
  if (shortRecovery) {
    score += Math.min(20, shortRecovery * 7);
    signals.push({ code: 'short_recovery', text: shortRecovery === 1 ? 'less than 12 hours’ rest between sessions' : `${shortRecovery} times with less than 12 hours’ rest` });
  }
  const long = week.filter((s) => (s.end.getTime() - s.start.getTime()) / H > 3).length;
  if (long) {
    score += Math.min(20, long * 10);
    signals.push({ code: 'long_session', text: long === 1 ? 'a session over 3 hours' : `${long} sessions over 3 hours` });
  }

  const intensity = n ? week.reduce((t, s) => t + (INTENSITY[s.sport.toLowerCase()] ?? 1), 0) / n : 1;
  score *= intensity;
  if (age && age > 35) {
    score *= 1.15;
    if (score > 30) signals.push({ code: 'age', text: 'recovery takes longer after 35' });
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  const level = levelOf(score);
  const hours = week.reduce((t, s) => t + (s.end.getTime() - s.start.getTime()) / H, 0);
  return {
    score,
    level,
    signals,
    week: { sessions: n, hours: Math.round(hours * 10) / 10, sports: [...new Set(week.map((s) => s.sport))] },
    advice: ADVICE[level],
  };
}

/** The player's sessions in the two weeks around now: their bookings and the matches they joined (each session once). */
export async function sessionsOf(userId: string, db: Queryable = pool): Promise<{ sessions: Session[]; age: number | null; now: Date }> {
  const { rows } = await db.query<{ start: string; end: string; sport: string }>(
    `SELECT DISTINCT ON (s.slot_id) to_char(s.slot_date + s.start_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start,
            to_char(s.slot_date + s.end_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "end", sp.sport_name AS sport
       FROM slots s
       JOIN courts c ON c.court_id = s.court_id
       JOIN sports sp ON sp.sport_id = c.sport_id
       JOIN bookings b ON b.slot_id = s.slot_id AND ${liveBooking('b')}
      WHERE s.slot_date BETWEEN app_now()::date - 14 AND app_now()::date + 14
        AND (b.user_id = $1 OR EXISTS (
              SELECT 1 FROM matches m JOIN match_players mp ON mp.match_id = m.match_id
               WHERE m.booking_id = b.booking_id AND m.match_status <> 'Cancelled' AND mp.user_id = $1 AND mp.player_status = 'Active'))
      ORDER BY s.slot_id`,
    [userId],
  );
  const { rows: meta } = await db.query<{ age: number | null; now: string }>(
    `SELECT extract(year FROM age(app_now()::date, date_of_birth))::int AS age, to_char(app_now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS now
       FROM users WHERE user_id = $1`,
    [userId],
  );
  return {
    sessions: rows.map((r) => ({ start: new Date(r.start), end: new Date(r.end), sport: r.sport })),
    age: meta[0]?.age ?? null,
    now: new Date(meta[0]?.now ?? Date.now()),
  };
}

/** Risk now, or as it would be with one more session (the slot the player is about to book). */
export async function injuryRisk(userId: string, withSlotId?: string, db: Queryable = pool): Promise<InjuryRisk> {
  const { sessions, age, now } = await sessionsOf(userId, db);
  let reference = now;
  if (withSlotId) {
    const { rows } = await db.query<{ start: string; end: string; sport: string }>(
      `SELECT to_char(s.slot_date + s.start_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start, to_char(s.slot_date + s.end_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "end",
              sp.sport_name AS sport
         FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id WHERE s.slot_id = $1`,
      [withSlotId],
    );
    if (rows[0]) {
      const extra = { start: new Date(rows[0].start), end: new Date(rows[0].end), sport: rows[0].sport };
      if (!sessions.some((s) => s.start.getTime() === extra.start.getTime())) sessions.push(extra);
      reference = extra.start;
    }
  }
  return scoreSessions(sessions, reference, age);
}
