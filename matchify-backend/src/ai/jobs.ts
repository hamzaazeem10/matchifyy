import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { detectNoShows } from '../attendance/penalties.js';
import { describe, notifyFacility } from '../bookings/actions.js';
import { aiCall, aiConfigured } from './client.js';
import { injuryRisk } from './injury.js';
import { notifyMatchFound } from './matching.js';
import { logEvent, sendOnce } from './notify.js';
import { attendanceConfirmed } from './attendance.js';
import { preferencesOf } from '../notifications/routes.js';
import { demandFor, scoreBookings } from './predictions.js';
import { freshPolicies } from '../admin/policies.js';
import { expireChallenges } from './rivals.js';
import { habitsOf, personalSuggestions } from './suggestions.js';
import { suggestionCache } from './routes.js';
import { log } from '../logger.js';
import { liveBooking } from '../bookings/eligibility.js';
import { detectOpenMatches } from './openMatches.js';
import { expireJoinRequests } from '../matches/requests.js';
import { eventReminderSweep } from '../events/announce.js';

/*
 * Smart notifications (proposal 6.14) and scheduled retraining. An event-driven part runs when something happens
 * (a booking, a match), and a sweep runs every 5 minutes for the time-based ones:
 *   - booking reminder 2 hours before, when the no-show risk is above 0.50; the owner (and staff) are told once when it's
 *     above 0.60
 *   - player match found: when a match with open spots is created, its best-matched players nearby hear about it
 *   - peak-hour warning: a player's usual slot (day and hour, at the places they play) is over 70% booked
 *   - slot suggestion: on Monday mornings, players with a routine but nothing booked get their best usual time
 *   - demand surge: at 6 PM, owners whose facility is forecast well above a usual day tomorrow
 *   - injury risk advisory: after a booking that takes a player to High or Critical
 *   - rematch challenges are sent when they happen (rivals.ts)
 *   - reminders before a tournament game or a match, and new tournaments (events/announce.ts)
 * Each is sent once (ai_notification_log), and the optional ones respect the "Smart suggestions" setting.
 */

const SWEEP_MS = 5 * 60_000;
let timer: NodeJS.Timeout | null = null;
let lastRetrainDay = '';

interface Clock {
  date: string;
  hour: number;
  minute: number;
  dow: number; // 0 = Sunday
}

async function clock(): Promise<Clock> {
  const { rows } = await pool.query<Clock>(
    `SELECT app_now()::date::text AS date, extract(hour FROM app_now())::int AS hour, extract(minute FROM app_now())::int AS minute, extract(dow FROM app_now())::int AS dow`,
  );
  return rows[0]!;
}

// ------------------------------------------------------------------ events
/** After a booking: score its no-show risk (owners see it at once) and check the player's load. Never throws. */
export async function onBookingCreated(bookingId: string, userId: string): Promise<void> {
  suggestionCache.forget(`${userId}|`);
  try {
    const scores = await scoreBookings([bookingId]);
    const s = scores.get(bookingId);
    if (s && s.probability !== null && s.probability >= (await freshPolicies()).noShow.ownerAlertAt) await alertOwner(bookingId);
    const risk = await injuryRisk(userId);
    if (risk.level === 'High' || risk.level === 'Critical') {
      const { rows } = await pool.query<{ week: string }>(`SELECT to_char(app_now(), 'IYYY-IW') AS week`);
      await sendOnce(userId, 'injury_advisory', `${rows[0]!.week}:${risk.level}`, {
        type: 'system',
        title: risk.level === 'Critical' ? 'Please take care: heavy week' : 'Consider a rest day',
        message: `${risk.advice} This week: ${risk.week.sessions} sessions (${risk.week.hours} hours).`,
        link: '/dashboard',
      });
    }
  } catch (error) {
    log.error('[ai] after-booking checks failed', { error });
  }
}

export async function onMatchCreated(matchId: string): Promise<void> {
  try {
    await notifyMatchFound(matchId);
  } catch (error) {
    log.error('[ai] match-found notifications failed', { error });
  }
}

async function alertOwner(bookingId: string): Promise<void> {
  const { rows } = await pool.query<{ owner_id: string; ground_id: string; booking_id: string; first_name: string; ground_name: string; court_name: string; slot_date: string; start_time: string; end_time: string; risk: string; alerted: boolean }>(
    `SELECT g.owner_id, g.ground_id, b.booking_id, u.first_name, g.ground_name, c.court_name, s.slot_date, s.start_time, s.end_time, b.no_show_risk AS risk,
            b.owner_alerted_at IS NOT NULL AS alerted
       FROM bookings b JOIN users u ON u.user_id = b.user_id JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE b.booking_id = $1 AND b.booking_status IN ('Pending', 'Confirmed')`,
    [bookingId],
  );
  const b = rows[0];
  if (!b || b.alerted || (await attendanceConfirmed([bookingId])).size) return;
  const claimed = await pool.query('UPDATE bookings SET owner_alerted_at = now() WHERE booking_id = $1 AND owner_alerted_at IS NULL', [bookingId]);
  if (!claimed.rowCount) return;
  const client = await pool.connect();
  try {
    await notifyFacility(
      client,
      b,
      'High no-show risk',
      `${b.first_name}’s booking for ${describe(b)} has a ${Math.round(Number(b.risk) * 100)}% chance of a no-show. We’ll remind them 2 hours before; you may want to ask for payment in advance.`,
    );
  } finally {
    client.release();
  }
  await logEvent('noshow_owner_alert', 'sent');
}

// ------------------------------------------------------------------ sweeps
/** Scores the next day's bookings, reminds risky players 2 hours before, and tells owners about high-risk ones. */
export async function noShowSweep(): Promise<{ scored: number; reminders: number; alerts: number }> {
  const { rows } = await pool.query<{ booking_id: string }>(
    `SELECT b.booking_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
      WHERE b.booking_status IN ('Pending', 'Confirmed')
        AND (s.slot_date + s.start_time) BETWEEN app_now() AND app_now() + interval '26 hours'
        AND (b.no_show_scored_at IS NULL OR b.no_show_scored_at < now() - interval '6 hours'
             OR ((s.slot_date + s.start_time) <= app_now() + interval '2 hours 15 minutes' AND b.no_show_scored_at < now() - interval '30 minutes'))
      LIMIT 500`,
  );
  if (rows.length) await scoreBookings(rows.map((r) => r.booking_id), pool, true);

  const { rows: due } = await pool.query<{ booking_id: string; user_id: string; ground_name: string; court_name: string; slot_date: string; start_time: string; end_time: string }>(
    `SELECT b.booking_id, b.user_id, g.ground_name, c.court_name, s.slot_date, s.start_time, s.end_time
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE b.booking_status IN ('Pending', 'Confirmed') AND b.reminder_sent_at IS NULL AND b.no_show_risk >= $1
        AND (s.slot_date + s.start_time) BETWEEN app_now() AND app_now() + interval '2 hours 15 minutes'`,
    [(await freshPolicies()).noShow.reminderAt],
  );
  let reminders = 0;
  const confirmed = await attendanceConfirmed(due.map((b) => b.booking_id));
  for (const b of due) {
    // Claimed first, so a retried or overlapping sweep never sends the same reminder twice.
    const claimed = await pool.query('UPDATE bookings SET reminder_sent_at = now() WHERE booking_id = $1 AND reminder_sent_at IS NULL', [b.booking_id]);
    if (!claimed.rowCount) continue;
    if (confirmed.has(b.booking_id)) continue; // they've already said they're coming
    if (!(await preferencesOf(b.user_id)).categories.booking.inApp) continue; // booking notifications switched off
    await pool.query(`SELECT 1 FROM create_notification($1, 'booking', 'See you soon?', $2, $3)`, [
      b.user_id,
      `Your booking at ${b.ground_name} starts soon (${describe(b)}). Tap “I’m coming” in My bookings, or cancel now if you can’t make it so someone else can play.`,
      b.booking_id,
    ]);
    reminders++;
  }
  if (reminders) await logEvent('noshow_reminder', 'sent', reminders);

  const { rows: risky } = await pool.query<{ booking_id: string }>(
    `SELECT b.booking_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
      WHERE b.booking_status IN ('Pending', 'Confirmed') AND b.owner_alerted_at IS NULL AND b.no_show_risk >= $1
        AND (s.slot_date + s.start_time) BETWEEN app_now() AND app_now() + interval '26 hours'`,
    [(await freshPolicies()).noShow.ownerAlertAt],
  );
  for (const r of risky) await alertOwner(r.booking_id);
  return { scored: rows.length, reminders, alerts: risky.length };
}

/** Players whose usual slot (at the places they play) is over 70% booked today or tomorrow, and who haven't booked it. */
export async function peakHourSweep(c: Clock): Promise<number> {
  const { rows: players } = await pool.query<{ user_id: string }>(
    `SELECT DISTINCT b.user_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN users u ON u.user_id = b.user_id
      WHERE ${liveBooking('b')} AND s.slot_date >= app_now()::date - 60 AND u.is_active AND NOT coalesce(u.is_simulated, false)
      LIMIT 500`,
  );
  let sent = 0;
  for (const p of players) {
    const h = await habitsOf(p.user_id);
    if (!h.windows.length || !h.grounds.length) continue;
    const grounds = h.grounds.map((g) => g.groundId);
    for (const w of h.windows) {
      const { rows } = await pool.query<{ date: string; booked: number; total: number; mine: boolean; ground_name: string }>(
        `SELECT s.slot_date::text AS date, count(*) FILTER (WHERE s.status = 'Booked')::int AS booked, count(*)::int AS total,
                bool_or(EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id AND b.user_id = $1 AND ${liveBooking('b')})) AS mine,
                min(g.ground_name) AS ground_name
           FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
          WHERE c.ground_id = ANY($2::bigint[]) AND s.status <> 'Blocked'
            AND s.slot_date BETWEEN app_now()::date AND app_now()::date + 1 AND extract(isodow FROM s.slot_date) = $3
            AND extract(hour FROM s.start_time) = $4 AND (s.slot_date + s.start_time) > app_now() + interval '1 hour'
          GROUP BY s.slot_date`,
        [p.user_id, grounds, w.dow, w.hour],
      );
      for (const r of rows) {
        if (r.mine || r.total < 2 || r.booked / r.total <= 0.7 || r.booked >= r.total) continue;
        const hour = `${((w.hour + 11) % 12) + 1} ${w.hour < 12 ? 'AM' : 'PM'}`;
        const ok = await sendOnce(p.user_id, 'peak_hour', `${r.date}|${w.hour}`, {
          type: 'suggestion',
          title: 'Your usual slot is filling fast',
          message: `${r.booked} of ${r.total} courts around ${hour} ${r.date === c.date ? 'today' : 'tomorrow'} are booked at ${r.ground_name}. Book soon if you want to play.`,
          link: `/discover?date=${r.date}`,
          dailyLimit: 1,
        });
        if (ok) sent++;
      }
    }
  }
  if (sent) await logEvent('peak_hour_warning', 'sent', sent);
  return sent;
}

/** Monday mornings: players with a routine and nothing booked this week get their best usual time. */
export async function weeklySlotSuggestions(): Promise<number> {
  const { rows } = await pool.query<{ user_id: string; week: string }>(
    `SELECT DISTINCT b.user_id, to_char(app_now(), 'IYYY-IW') AS week FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN users u ON u.user_id = b.user_id
      WHERE ${liveBooking('b')} AND s.slot_date >= app_now()::date - 60 AND u.is_active
        AND NOT EXISTS (SELECT 1 FROM bookings b2 JOIN slots s2 ON s2.slot_id = b2.slot_id
                         WHERE b2.user_id = b.user_id AND b2.booking_status IN ('Pending', 'Confirmed') AND s2.slot_date BETWEEN app_now()::date AND app_now()::date + 7)
      LIMIT 500`,
  );
  let sent = 0;
  for (const r of rows) {
    const { suggestions } = await personalSuggestions(r.user_id, null, 1);
    const s = suggestions[0];
    if (!s) continue;
    const ok = await sendOnce(r.user_id, 'slot_suggestion', r.week, {
      type: 'suggestion',
      title: 'Your usual time is open',
      message: `${s.facilityName}, ${s.date} at ${s.startTime}: ${s.reasons[0] ?? ''}.`,
      link: `/discover/${s.facilityId}?date=${s.date}`,
    });
    if (ok) sent++;
  }
  if (sent) await logEvent('slot_suggestion', 'sent', sent);
  return sent;
}

/** 6 PM: owners whose facility is forecast well above a usual day tomorrow. */
export async function demandSurgeSweep(c: Clock): Promise<number> {
  const { rows } = await pool.query<{ ground_id: string; owner_id: string; ground_name: string }>(
    `SELECT ground_id, owner_id, ground_name FROM grounds WHERE approval_status = 'approved' AND operating_status = 'active'`,
  );
  if (!rows.length) return 0;
  const forecasts = await demandFor(rows.map((r) => r.ground_id), 2);
  let sent = 0;
  for (const f of forecasts) {
    if (!f.surgeTomorrow) continue;
    const g = rows.find((r) => r.ground_id === f.facilityId)!;
    const ok = await sendOnce(g.owner_id, 'demand_surge', `${g.ground_id}|${c.date}`, {
      type: 'system',
      title: 'Busy day ahead',
      message: `${g.ground_name} is expected to get about ${Math.round(f.expectedTomorrow)} bookings tomorrow, against ${f.typicalPerDay} on a usual day. Consider more staff, extra slots or peak pricing.`,
      link: '/analytics',
    });
    if (ok) sent++;
  }
  if (sent) await logEvent('demand_surge', 'sent', sent);
  return sent;
}

/** Matches created in the last day that still need players (catches matches made while the AI service was down). */
/** Every upcoming match that still needs players (6.5 detection); notifications are deduplicated per player and match. */
async function matchFoundSweep(): Promise<void> {
  await expireJoinRequests();
  for (const r of await detectOpenMatches()) await notifyMatchFound(r.matchId);
}

/** Only one API instance runs a sweep at a time (others skip that tick); notifications are deduplicated anyway. */
const SWEEP_LOCK = 4_206_317;

export async function sweep(): Promise<void> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [SWEEP_LOCK]);
    if (!rows[0]?.ok) return;
    try {
      await sweepOnce();
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [SWEEP_LOCK]);
    }
  } finally {
    client.release();
  }
}

/** Claims a once-only run (any instance); false when another instance already did it. */
async function claimRun(job: string, runKey: string): Promise<boolean> {
  const { rowCount } = await pool.query('INSERT INTO job_runs (job, run_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [job, runKey]);
  return (rowCount ?? 0) > 0;
}

async function sweepOnce(): Promise<void> {
  const c = await clock();
  await noShowSweep();
  if (config.NO_SHOW_AUTO_FLAG) await withTransaction((db) => detectNoShows(db));
  await expireChallenges();
  await eventReminderSweep();
  if (c.minute < 5) {
    // hourly
    await matchFoundSweep();
    if (c.hour >= 9 && c.hour <= 20) await peakHourSweep(c);
    if (c.dow === 1 && c.hour === 9) await weeklySlotSuggestions();
    if (c.hour === 18) await demandSurgeSweep(c);
    if (aiConfigured() && c.dow === config.AI_RETRAIN_DAY && c.hour === config.AI_RETRAIN_HOUR && lastRetrainDay !== c.date) {
      lastRetrainDay = c.date;
      if (!(await claimRun('weekly_retrain', c.date))) return;
      await aiCall('/admin/retrain', { reason: 'weekly' }, { timeoutMs: 10_000 });
    }
  }
}

export function startAiJobs(): void {
  if (config.AI_JOBS !== 'on' || timer) return;
  const run = () => sweep().catch((error) => log.error('[ai] sweep failed', { error }));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, SWEEP_MS);
  timer.unref();
}

export function stopAiJobs(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
