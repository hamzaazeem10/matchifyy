import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { aiAvailable, aiCall, aiConfigured } from './client.js';
import { injuryRisk } from './injury.js';
import { llmAvailable, llmStatus } from './llm/index.js';
import { logEvent } from './notify.js';
import { demandFor, scoreBookings } from './predictions.js';
import { demandInsights } from './demandInsights.js';
import { revenueForecast } from './revenueForecast.js';
import { recommendFor } from './recommendations.js';
import { searchAreas } from './areas.js';
import { attendanceConfirmed, CONFIRM_KIND } from './attendance.js';
import { describe, notifyFacility } from '../bookings/actions.js';
import { nearbyPlaces } from './nearbyPlaces.js';
import { recommendQuery, recommendVenues } from './recommendEngine.js';
import { findFacilities, searchQuery } from '../venues/discovery.js';
import { alternatives, personalSuggestions } from './suggestions.js';
import { TtlCache } from './cache.js';
import { knowledgeStore, type KnowledgeStatus } from '../assistant/knowledgeStore.js';

// Suggestions change slowly: two minutes per user (and rounded location) is fresh enough, and a booking clears them.
export const suggestionCache = new TtlCache<unknown>(2 * 60_000);
const place = (o: { lat: number; lng: number } | null) => (o ? `${o.lat.toFixed(2)},${o.lng.toFixed(2)}` : '-');

/*
 * The app's AI endpoints. The browser never talks to the AI service: everything goes through here, so the service's key
 * stays on the server, permissions are checked in one place, and every feature has a rule-based answer when the AI
 * service is slow or down.
 */

export const aiRouter = Router();
aiRouter.use(requireAuth);

const origin = z
  .object({ lat: z.coerce.number().min(-90).max(90).optional(), lng: z.coerce.number().min(-180).max(180).optional() })
  .transform((o) => (o.lat !== undefined && o.lng !== undefined ? { lat: o.lat, lng: o.lng } : null));

/** Facilities this player may like (home screen, Discover). */
aiRouter.get('/recommendations', async (req, res) => {
  const me = authOf(req).userId;
  const o = origin.parse(req.query);
  const recs = (await suggestionCache.get(`${me}|recs|${place(o)}`, () => recommendFor(me, o, 5))) as Awaited<ReturnType<typeof recommendFor>>;
  if (recs.length) await logEvent('recommendation', 'shown', recs.length);
  res.json(recs.map((r) => ({ facility: r.facility, reasons: r.reasons, score: Math.round(r.score * 1000) / 1000 })));
});

/**
 * GET /ai/recommendations/venues — registered venues ranked for this player, with filters (sport, area or device
 * location, radius, budget, rating, amenities, indoor/outdoor, time of day) and a reason for each pick. Beside them,
 * sports places on the map near the player that aren't on Matchify (never bookable, never scored).
 */
aiRouter.get('/recommendations/venues', async (req, res) => {
  const me = authOf(req).userId;
  const q = recommendQuery.parse(req.query);
  const key = `${me}|venues|${JSON.stringify(q)}`;
  const result = (await suggestionCache.get(key, async () => {
    const recs = await recommendVenues(me, q);
    const nearby = recs.location
      ? await nearbyPlaces(
          { lat: recs.location.lat, lng: recs.location.lng },
          { sportId: q.sport, city: q.city, radiusKm: q.radius_km ?? 10, limit: 6, venues: await findFacilities(searchQuery.parse({})) },
        ).catch(() => null)
      : null;
    return { ...recs, nearbyUnlisted: nearby };
  })) as Awaited<ReturnType<typeof recommendVenues>> & { nearbyUnlisted: Awaited<ReturnType<typeof nearbyPlaces>> | null };
  if (result.data.length) await logEvent('recommendation', 'shown', result.data.length);
  res.json({
    ...result,
    data: result.data.map((r) => ({
      facility: r.facility,
      score: r.score,
      matchScore: r.matchScore,
      reasons: r.explanations.map((e) => e.text),
      explanations: r.explanations,
      openSlots: r.openSlots,
      openSlotsInTime: r.openSlotsInTime,
      ...(r.distanceKm !== null ? { distanceKm: r.distanceKm } : {}),
    })),
  });
});

/** GET /ai/recommendations/areas — OpenStreetMap localities to pick as "where I am" (featured first; ?q= to search). */
aiRouter.get('/recommendations/areas', (req, res) => {
  const q = z
    .object({ q: z.string().max(60).optional(), city: z.enum(['Islamabad', 'Rawalpindi']).optional() })
    .parse(req.query);
  res.json(searchAreas(q.q, q.city, 30).map((a) => ({ id: a.id, name: a.name, city: a.city, lat: a.lat, lng: a.lng })));
});

/** Open slots that fit this player's routine. */
aiRouter.get('/slot-suggestions', async (req, res) => {
  const me = authOf(req).userId;
  const o = origin.parse(req.query);
  const { suggestions, habits } = (await suggestionCache.get(`${me}|slots|${place(o)}`, () => personalSuggestions(me, o, 3))) as Awaited<ReturnType<typeof personalSuggestions>>;
  if (suggestions.length) await logEvent('slot_suggestion', 'shown', suggestions.length);
  res.json({ suggestions, hasRoutine: habits.windows.length > 0 });
});

/** When a slot is taken: the nearest alternatives (same place other time, other court, nearby facility). */
aiRouter.get('/alternatives', async (req, res) => {
  const q = z.object({ slot_id: z.string() }).parse(req.query);
  const slotId = parseId(q.slot_id, 'Slot');
  const list = await alternatives(slotId, origin.parse(req.query), 3);
  if (list.length) await logEvent('alternative', 'shown', list.length);
  res.json(list);
});

/** The player's own training load (never shown to anyone else). With slot_id: as it would be after booking that slot. */
aiRouter.get('/injury-risk', async (req, res) => {
  const me = authOf(req).userId;
  const q = z.object({ slot_id: z.string().optional() }).parse(req.query);
  res.json(await injuryRisk(me, q.slot_id ? parseId(q.slot_id, 'Slot') : undefined));
});

/** Where the user tapped a suggestion (to measure whether suggestions help). */
aiRouter.post('/events', async (req, res) => {
  const b = z.object({ kind: z.enum(['recommendation', 'slot_suggestion', 'alternative', 'match_suggestion']), action: z.enum(['opened', 'booked']) }).parse(req.body);
  await logEvent(b.kind, b.action);
  res.status(204).end();
});

/** No-show risk for bookings at facilities this user runs. */
aiRouter.get('/no-show', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const q = z.object({ booking_ids: z.string() }).parse(req.query);
  const ids = [...new Set(q.booking_ids.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 200).map((s) => parseId(s, 'Booking'));
  const { rows } = await pool.query<{ booking_id: string }>(
    `SELECT b.booking_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
      WHERE b.booking_id = ANY($1::bigint[]) AND ($2::boolean OR manages_ground(c.ground_id, $3))`,
    [ids, auth.role === 'admin', auth.userId],
  );
  const scores = await scoreBookings(rows.map((r) => r.booking_id));
  const confirmed = await attendanceConfirmed(rows.map((r) => r.booking_id));
  res.json([...scores.values()].map((s) => ({ ...s, confirmed: confirmed.has(s.bookingId) })));
});

/** The player's own upcoming bookings they've confirmed ("I'm coming"), for My bookings. */
aiRouter.get('/attendance-confirmations', requireRole('player', 'team_captain'), async (req, res) => {
  const me = authOf(req).userId;
  const q = z.object({ booking_ids: z.string().max(2000) }).parse(req.query);
  const ids = [...new Set(q.booking_ids.split(',').map((s) => s.trim()).filter((s) => /^\d{1,18}$/.test(s)))].slice(0, 200);
  const { rows } = await pool.query<{ booking_id: string }>('SELECT booking_id::text FROM bookings WHERE booking_id = ANY($1::bigint[]) AND user_id = $2', [ids, me]);
  res.json({ confirmed: [...(await attendanceConfirmed(rows.map((r) => r.booking_id)))] });
});

/**
 * POST /ai/bookings/:id/attendance-confirmation — "I'm coming", for the player's own upcoming booking. Repeating it
 * changes nothing. If the owner was warned about this booking, they're told once that the player confirmed.
 */
aiRouter.post('/bookings/:id/attendance-confirmation', requireRole('player', 'team_captain'), async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Booking');
  const { rows } = await pool.query<{ owner_id: string; ground_id: string; booking_id: string; first_name: string; ground_name: string; court_name: string; slot_date: string; start_time: string; end_time: string; alerted: boolean; upcoming: boolean; status: string }>(
    `SELECT g.owner_id, g.ground_id, b.booking_id, u.first_name, g.ground_name, c.court_name, s.slot_date, s.start_time, s.end_time,
            b.owner_alerted_at IS NOT NULL AS alerted, (s.slot_date + s.start_time) > app_now() AS upcoming, b.booking_status AS status
       FROM bookings b JOIN users u ON u.user_id = b.user_id JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE b.booking_id = $1 AND b.user_id = $2`,
    [id, me],
  );
  const b = rows[0];
  if (!b) throw notFound('Booking not found. It may have been removed.');
  if (b.status !== 'Pending' && b.status !== 'Confirmed') throw conflict('Only an active booking can be confirmed.');
  if (!b.upcoming) throw conflict('This session has already started.');
  const { rowCount } = await pool.query(`INSERT INTO ai_notification_log (user_id, kind, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [me, CONFIRM_KIND, id]);
  if (rowCount && b.alerted) {
    const client = await pool.connect();
    try {
      await notifyFacility(client, b, 'Player confirmed', `${b.first_name} confirmed they’re coming to ${describe(b)}.`);
    } finally {
      client.release();
    }
  }
  if (rowCount) await logEvent('attendance_confirmation', 'accepted');
  res.json({ bookingId: id, confirmed: true });
});

/** Demand forecast for the owner's facilities (or one). */
aiRouter.get('/demand', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const q = z.object({ ground_id: z.string().optional(), days: z.coerce.number().int().min(1).max(14).default(7) }).parse(req.query);
  const { rows } = await pool.query<{ ground_id: string }>(
    `SELECT ground_id FROM grounds WHERE approval_status = 'approved' AND ($1::boolean OR manages_ground(ground_id, $2))
        AND ($3::bigint IS NULL OR ground_id = $3) ORDER BY ground_name`,
    [auth.role === 'admin', auth.userId, q.ground_id ? parseId(q.ground_id, 'Facility') : null],
  );
  if (q.ground_id && !rows.length) throw notFound('That facility no longer exists.');
  res.json(await demandFor(rows.map((r) => r.ground_id).slice(0, 30), q.days));
});

/**
 * GET /ai/demand/insights?ground_id= — for one venue the user owns or works at (or any, for admins): consistently full
 * and consistently empty day-and-hour windows, fill by sport vs the city, how much history there is, and a backtest.
 */
aiRouter.get('/demand/insights', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const { ground_id } = z.object({ ground_id: z.string({ error: 'Choose a facility.' }) }).parse(req.query);
  const id = parseId(ground_id, 'Facility');
  const { rowCount } = await pool.query('SELECT 1 FROM grounds WHERE ground_id = $1 AND ($2::boolean OR manages_ground(ground_id, $3))', [id, auth.role === 'admin', auth.userId]);
  if (!rowCount) throw notFound('That facility no longer exists.');
  res.json(await demandInsights(id));
});

/**
 * GET /ai/revenue/forecast?ground_id=&days= — expected booking value for the coming days at one venue, with a range and
 * a backtest. The venue's owner or an admin only: staff don't see revenue (as in the revenue reports).
 */
aiRouter.get('/revenue/forecast', requireRole('ground_owner', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const q = z.object({ ground_id: z.string({ error: 'Choose a facility.' }), days: z.coerce.number().int().min(1).max(14).default(7) }).parse(req.query);
  const id = parseId(q.ground_id, 'Facility');
  const { rowCount } = await pool.query('SELECT 1 FROM grounds WHERE ground_id = $1 AND ($2::boolean OR owner_id = $3)', [id, auth.role === 'admin', auth.userId]);
  if (!rowCount) throw notFound('That facility no longer exists.');
  res.json(await revenueForecast(id, q.days));
});

// ------------------------------------------------------------------ admin
interface ModelsPayload {
  models: Record<string, { live_version: string | null; live: Record<string, unknown> | null; history: Record<string, unknown>[] }>;
  retraining: Record<string, unknown>;
  data: Record<string, number> | null;
  real_data_target: Record<string, number>;
  llm: boolean;
}

aiRouter.get('/status', requireRole('admin'), async (_req, res) => {
  const [models, events, notes, assistant, behaviour] = await Promise.all([
    aiCall<ModelsPayload>('/models'),
    pool.query<{ kind: string; action: string; n: number }>(
      `SELECT kind, action, count(*)::int AS n FROM ai_events WHERE created_at > now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1, 2`,
    ),
    pool.query<{ kind: string; n: number }>(`SELECT kind, count(*)::int AS n FROM ai_notification_log WHERE sent_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC`),
    pool.query<{ questions: number; scripted: number; llm: number; unsure: number; helpful: number; unhelpful: number; handoffs: number; to_label: number }>(
      `SELECT count(*) FILTER (WHERE sender = 'user')::int AS questions,
              count(*) FILTER (WHERE sender = 'user' AND route = 'script')::int AS scripted,
              count(*) FILTER (WHERE sender = 'user' AND route = 'llm')::int AS llm,
              count(*) FILTER (WHERE sender = 'user' AND route IN ('clarify', 'fallback'))::int AS unsure,
              count(*) FILTER (WHERE sender = 'assistant' AND helpful)::int AS helpful,
              count(*) FILTER (WHERE sender = 'assistant' AND helpful = false)::int AS unhelpful,
              count(*) FILTER (WHERE route = 'handoff')::int AS handoffs,
              count(*) FILTER (WHERE sender = 'user' AND label_intent IS NULL AND (confidence IS NULL OR confidence < 0.65))::int AS to_label
         FROM assistant_messages WHERE created_at > now() - interval '30 days'`,
    ),
    // Anonymized behaviour summary: no names, only counts.
    pool.query<{ busiest_hour: number | null; busiest_day: number | null; avg_lead_hours: number | null; prepaid_share: number | null; repeat_share: number | null; noshow_rate: number | null }>(
      `WITH b AS (
         SELECT b.user_id, s.slot_date, s.start_time, b.booking_status, b.booked_at,
                EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.payment_status = 'Paid') AS prepaid
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id WHERE s.slot_date > app_now()::date - 60
       )
       SELECT (SELECT extract(hour FROM start_time)::int FROM b GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS busiest_hour,
              (SELECT extract(isodow FROM slot_date)::int FROM b GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS busiest_day,
              (SELECT avg(extract(epoch FROM ((slot_date + start_time) - (booked_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Karachi'))) / 3600)::float FROM b) AS avg_lead_hours,
              (SELECT avg(prepaid::int)::float FROM b) AS prepaid_share,
              (SELECT avg((n > 1)::int)::float FROM (SELECT user_id, count(*) AS n FROM b GROUP BY 1) x) AS repeat_share,
              (SELECT (count(*) FILTER (WHERE booking_status = 'No-Show'))::float / nullif(count(*) FILTER (WHERE booking_status IN ('Completed', 'No-Show')), 0) FROM b) AS noshow_rate`,
    ),
  ]);
  res.json({
    service: { configured: aiConfigured(), reachable: models !== null, available: aiAvailable() },
    models: models?.models ?? null,
    retraining: models?.retraining ?? null,
    data: models?.data ?? null,
    realDataTarget: models?.real_data_target ?? null,
    // The chat assistant's language model runs in this backend (Groq or Gemini); keys are never included.
    llm: llmAvailable(),
    llmProviders: llmStatus(),
    events: events.rows,
    notifications: notes.rows,
    assistant: assistant.rows[0],
    behaviour: behaviour.rows[0],
    knowledge: knowledgeSummary(knowledgeStore.status()),
  });
});

const knowledgeSummary = (k: KnowledgeStatus) => ({
  ok: k.ok,
  version: k.version,
  loadedAt: k.loadedAt,
  sections: k.sections.length,
  byStatus: k.sections.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.status]: (acc[s.status] ?? 0) + 1 }), {}),
  stale: k.sections.filter((s) => s.stale).map((s) => s.id),
  problems: k.problems,
  usingPreviousVersion: k.usingPreviousVersion,
});

/** The assistant's knowledge file: each section's status and when it was last checked against the code. */
aiRouter.get('/knowledge', requireRole('admin'), (_req, res) => {
  res.json(knowledgeStore.status());
});

/** Reads knowledge/platform.json again now (it is also picked up on its own within 30 seconds). */
aiRouter.post('/knowledge/reload', requireRole('admin'), (_req, res) => {
  const status = knowledgeStore.reload();
  res.status(status.problems.some((p) => p.level === 'error') ? 422 : 200).json(status);
});

aiRouter.post('/retrain', requireRole('admin'), async (req, res) => {
  const b = z.object({ models: z.array(z.enum(['noshow', 'demand', 'recommend', 'chatbot'])).optional() }).parse(req.body ?? {});
  if (!aiConfigured()) throw forbidden('The AI service isn’t set up on this server.');
  const state = await aiCall<{ status?: string }>('/admin/retrain');
  if (state?.status === 'running') throw conflict('Models are already being retrained. Check back in a few minutes.');
  const r = await aiCall<Record<string, unknown>>('/admin/retrain', { models: b.models ?? null, reason: 'admin' }, { timeoutMs: 10_000 });
  if (!r) return void res.status(503).json({ message: 'The AI service didn’t answer. Try again in a minute.' });
  res.status(202).json(r);
});
