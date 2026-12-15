import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { managesGround, parseId } from '../venues/access.js';
import { describe, lockBooking, notify, notifyFacility } from './actions.js';
import { loadBooking, reference, type BookingRow } from './view.js';

/*
 * Scorers (migration 026). The player who booked a court can ask someone on Matchify to keep the score of that game.
 * The scorer accepts or declines; once the game has started the scorer records the teams and the score, and can
 * correct it. The venue's owner and staff can record it too (their own scorer at the desk). Everyone in the booking
 * sees the scorecard.
 */

interface ScorecardRow {
  booking_id: string;
  scorer_id: string | null;
  scorer_name: string | null;
  scorer_status: 'requested' | 'accepted' | 'declined';
  team_a: string | null;
  team_b: string | null;
  score_a: number | null;
  score_b: number | null;
  notes: string | null;
  recorded_by_name: string | null;
  recorded_at: Date | null;
}

const SCORECARD_SQL = `SELECT sc.booking_id, sc.scorer_id, concat_ws(' ', su.first_name, su.last_name) AS scorer_name, sc.scorer_status,
    sc.team_a, sc.team_b, sc.score_a, sc.score_b, sc.notes, concat_ws(' ', ru.first_name, ru.last_name) AS recorded_by_name, sc.recorded_at
  FROM booking_scorecards sc
  LEFT JOIN users su ON su.user_id = sc.scorer_id
  LEFT JOIN users ru ON ru.user_id = sc.recorded_by`;

export function toScorecard(r: ScorecardRow) {
  return {
    scorer: r.scorer_id ? { id: String(r.scorer_id), name: r.scorer_name ?? '' } : null,
    scorerStatus: r.scorer_id ? r.scorer_status : null,
    result:
      r.recorded_at && r.team_a && r.team_b && r.score_a !== null && r.score_b !== null
        ? { teamA: r.team_a, teamB: r.team_b, scoreA: r.score_a, scoreB: r.score_b, notes: r.notes ?? '', recordedBy: r.recorded_by_name ?? '', recordedAt: r.recorded_at.toISOString() }
        : null,
  };
}
export type Scorecard = ReturnType<typeof toScorecard>;

export async function loadScorecard(bookingId: string, db: Queryable = pool): Promise<Scorecard> {
  const { rows } = await db.query<ScorecardRow>(`${SCORECARD_SQL} WHERE sc.booking_id = $1`, [bookingId]);
  return rows[0] ? toScorecard(rows[0]) : { scorer: null, scorerStatus: null, result: null };
}

const live = (b: BookingRow) => b.booking_status === 'Pending' || b.booking_status === 'Confirmed';
const started = (b: BookingRow) => new Date(b.starts_at).getTime() <= new Date(b.db_now).getTime();

/** Who may see a booking's scorecard: the player who booked, the scorer, and the venue. */
async function canSee(db: Queryable, b: BookingRow, userId: string): Promise<boolean> {
  if (String(b.user_id) === String(userId)) return true;
  const { rowCount } = await db.query('SELECT 1 FROM booking_scorecards WHERE booking_id = $1 AND scorer_id = $2', [b.booking_id, userId]);
  if (rowCount) return true;
  return managesGround(db, b.ground_id, userId);
}

// Mounted at /api itself, so sign-in is required per route: a router-wide requireAuth would also catch every route
// mounted after this one (the assistant's guest questions, for one).
export const scorersRouter = Router();

/** The scorecard of one booking. */
scorersRouter.get('/bookings/:id/scorecard', requireAuth, async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const b = await loadBooking(id).catch(() => null);
  if (!b || !(await canSee(pool, b, authOf(req).userId))) throw notFound('Booking not found.');
  res.json(await loadScorecard(id));
});

const pickBody = z.object({ scorerId: z.string().regex(/^\d{1,18}$/, 'Choose who keeps the score.') }).strict();

/** The player who booked asks someone to keep the score (replacing an earlier request that wasn't recorded yet). */
scorersRouter.put('/bookings/:id/scorer', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Booking');
  const { scorerId } = pickBody.parse(req.body);
  if (scorerId === String(me)) throw new HttpError(422, 'Ask someone else to keep the score: you’re playing.');
  const card = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    if (String(b.user_id) !== String(me)) throw notFound('Booking not found.');
    if (!live(b)) throw conflict('Only an upcoming or confirmed booking can have a scorer.');
    const { rows: who } = await db.query<{ name: string }>(
      `SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1 AND is_active AND suspended_at IS NULL`,
      [scorerId],
    );
    if (!who[0]) throw new HttpError(422, 'That person can’t be found on Matchify.');
    const { rows: existing } = await db.query<{ recorded_at: Date | null }>('SELECT recorded_at FROM booking_scorecards WHERE booking_id = $1', [id]);
    if (existing[0]?.recorded_at) throw conflict('The score is already recorded.');
    await db.query(
      `INSERT INTO booking_scorecards (booking_id, scorer_id, scorer_status) VALUES ($1, $2, 'requested')
       ON CONFLICT (booking_id) DO UPDATE SET scorer_id = EXCLUDED.scorer_id, scorer_status = 'requested', requested_at = now(), updated_at = now()`,
      [id, scorerId],
    );
    await notify(db, scorerId, 'Keep the score?', `${[b.first_name, b.last_name].filter(Boolean).join(' ')} asked you to keep the score of ${describe(b)} (${reference(id)}).`, id);
    return loadScorecard(id, db);
  });
  res.json(card);
});

/** The player who booked withdraws the request. */
scorersRouter.delete('/bookings/:id/scorer', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Booking');
  const card = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    if (String(b.user_id) !== String(me)) throw notFound('Booking not found.');
    const { rows } = await db.query<{ scorer_id: string | null; recorded_at: Date | null }>('SELECT scorer_id, recorded_at FROM booking_scorecards WHERE booking_id = $1', [id]);
    if (rows[0]?.recorded_at) throw conflict('The score is already recorded.');
    if (rows[0]?.scorer_id) {
      await db.query('DELETE FROM booking_scorecards WHERE booking_id = $1', [id]);
      await notify(db, rows[0].scorer_id, 'Scorer no longer needed', `You’re no longer keeping the score of ${describe(b)}.`, id);
    }
    return loadScorecard(id, db);
  });
  res.json(card);
});

const answerBody = z.object({ accept: z.boolean() }).strict();

/** The scorer accepts or declines. */
scorersRouter.post('/bookings/:id/scorer/answer', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Booking');
  const { accept } = answerBody.parse(req.body);
  const card = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    const { rows } = await db.query<{ scorer_id: string }>('SELECT scorer_id FROM booking_scorecards WHERE booking_id = $1 AND scorer_id = $2', [id, me]);
    if (!rows[0]) throw notFound('Scoring request not found.');
    await db.query('UPDATE booking_scorecards SET scorer_status = $2, updated_at = now() WHERE booking_id = $1', [id, accept ? 'accepted' : 'declined']);
    const { rows: name } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await notify(db, b.user_id, accept ? 'Scorer confirmed' : 'Scorer declined', `${name[0]!.name} ${accept ? 'will keep' : 'can’t keep'} the score of ${describe(b)}.`, id);
    return loadScorecard(id, db);
  });
  res.json(card);
});

const scoreBody = z
  .object({
    teamA: z.string().trim().min(1, 'Name the first side.').max(60, 'At most 60 characters.'),
    teamB: z.string().trim().min(1, 'Name the second side.').max(60, 'At most 60 characters.'),
    scoreA: z.number().int('Whole numbers only.').min(0, 'Scores can’t be negative.').max(9999, 'That score is too high.'),
    scoreB: z.number().int('Whole numbers only.').min(0, 'Scores can’t be negative.').max(9999, 'That score is too high.'),
    notes: z.string().trim().max(500, 'At most 500 characters.').optional().default(''),
  })
  .strict();

/** The accepted scorer, or the venue, records (or corrects) the score once the game has started. */
scorersRouter.put('/bookings/:id/score', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Booking');
  const body = scoreBody.parse(req.body);
  if (body.teamA.toLowerCase() === body.teamB.toLowerCase()) throw new HttpError(422, 'Give the two sides different names.');
  const card = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    const { rows } = await db.query<{ scorer_id: string | null; scorer_status: string; recorded_at: Date | null }>(
      'SELECT scorer_id, scorer_status, recorded_at FROM booking_scorecards WHERE booking_id = $1',
      [id],
    );
    const isScorer = !!rows[0] && String(rows[0].scorer_id) === String(me) && rows[0].scorer_status === 'accepted';
    const isVenue = await managesGround(db, b.ground_id, me);
    if (!isScorer && !isVenue) {
      if (rows[0] && String(rows[0].scorer_id) === String(me)) throw forbidden('Accept the request first, then record the score.');
      throw notFound('Booking not found.');
    }
    if (b.booking_status !== 'Confirmed' && b.booking_status !== 'Completed') throw conflict('Only a confirmed game can have a score.');
    if (!started(b)) throw conflict('The score can be recorded once the game has started.');
    const first = !rows[0]?.recorded_at;
    await db.query(
      `INSERT INTO booking_scorecards (booking_id, team_a, team_b, score_a, score_b, notes, recorded_by, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (booking_id) DO UPDATE SET team_a = EXCLUDED.team_a, team_b = EXCLUDED.team_b, score_a = EXCLUDED.score_a,
         score_b = EXCLUDED.score_b, notes = EXCLUDED.notes, recorded_by = EXCLUDED.recorded_by, recorded_at = now(), updated_at = now()`,
      [id, body.teamA, body.teamB, body.scoreA, body.scoreB, body.notes || null, me],
    );
    const line = `${body.teamA} ${body.scoreA} – ${body.scoreB} ${body.teamB}`;
    if (String(b.user_id) !== String(me)) await notify(db, b.user_id, first ? 'Score recorded' : 'Score corrected', `${describe(b)}: ${line}.`, id);
    if (isScorer && !isVenue) await notifyFacility(db, b, first ? 'Score recorded' : 'Score corrected', `${describe(b)}: ${line}.`);
    return loadScorecard(id, db);
  });
  res.json(card);
});

/** Games I've been asked to score, soonest first: pending requests, games to score, and what I've recorded. */
scorersRouter.get('/scoring', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const { rows } = await pool.query<{ booking_id: string }>(
    `SELECT sc.booking_id FROM booking_scorecards sc
      JOIN bookings bk ON bk.booking_id = sc.booking_id
      JOIN slots s ON s.slot_id = bk.slot_id
     WHERE sc.scorer_id = $1 AND sc.scorer_status <> 'declined' AND bk.booking_status IN ('Pending', 'Confirmed', 'Completed')
     ORDER BY (sc.recorded_at IS NOT NULL), s.slot_date, s.start_time LIMIT 50`,
    [me],
  );
  const items = [];
  for (const r of rows) {
    const b = await loadBooking(r.booking_id);
    items.push({
      bookingId: String(b.booking_id),
      reference: reference(b.booking_id),
      facilityName: b.ground_name,
      courtName: b.court_name,
      sportName: b.sport_name,
      date: b.slot_date,
      startTime: b.start_time.slice(0, 5),
      endTime: b.end_time.slice(0, 5),
      bookedBy: [b.first_name, b.last_name].filter(Boolean).join(' '),
      started: started(b),
      confirmed: b.booking_status === 'Confirmed' || b.booking_status === 'Completed',
      scorecard: await loadScorecard(r.booking_id),
    });
  }
  res.json(items);
});
