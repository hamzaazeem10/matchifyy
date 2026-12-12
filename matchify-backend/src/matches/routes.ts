import { onMatchCreated } from '../ai/jobs.js';
import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors.js';
import { listSports } from '../sports.js';
import { parseId } from '../venues/access.js';
import { describe } from '../bookings/actions.js';
import { BOOKING_COLUMNS, BOOKING_FROM, settleDueBookings, toBooking, type BookingRow } from '../bookings/view.js';
import { refreshReliability, LOW_RELIABILITY } from '../people/reliability.js';
import { clashFor, clashMessage } from './availability.js';
import { MATCH_SELECT, SKILL_LEVELS, loadMatchRow, matchDetail, toSummary, type MatchRow } from './view.js';
import { expireJoinRequests, joinLimiter } from './requests.js';

/**
 * Matches: a player turns one of their court bookings into a match others can ask to join.
 * Rules: only the booking's player organises it; one live match per booking; never more than max_players
 * (also enforced by a database trigger); one live request per player per match; a declined player can't ask again;
 * cancelling the booking cancels the match; the organizer records who turned up once it has been played.
 */
export const matchesRouter = Router();
matchesRouter.use(requireAuth);

const PLAYERS = ['player', 'team_captain'] as const;
/** How long after a match the organizer may still record or correct attendance. */
const ATTENDANCE_WINDOW_DAYS = 7;

export async function notifyMatch(db: Queryable, userId: string, type: 'match' | 'join_request', title: string, message: string, matchId: string, requestId?: string) {
  await db.query('SELECT 1 FROM create_notification($1, $2, $3, $4, NULL, $5, $6)', [userId, type, title, message, matchId, requestId ?? null]);
}

async function lockMatch(db: PoolClient, matchId: string, viewerId: string): Promise<MatchRow> {
  const { rowCount } = await db.query('SELECT 1 FROM matches WHERE match_id = $1 FOR UPDATE', [matchId]);
  if (!rowCount) throw notFound('Match not found. It may have been removed.');
  return loadMatchRow(matchId, viewerId, db);
}

function requireScheduled(m: MatchRow) {
  if (m.lifecycle === 'cancelled') throw conflict('This match has been cancelled.');
  if (m.lifecycle === 'completed') throw conflict('This match has already been played.');
}

const viewer = (req: Request) => authOf(req).userId;

// ------------------------------------------------------------------ lists
const listQuery = z.object({
  scope: z.enum(['find', 'mine']).optional(),
  search: z.string().max(100).optional(),
  sportId: z.string().max(60).optional(),
  skillLevel: z.enum(['Beginner', 'Intermediate', 'Advanced', 'all']).optional(),
  region: z.string().max(60).optional(),
  onlyWithSpots: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(), // larger asks are capped, not refused
});

matchesRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  await settleDueBookings();
  const params: unknown[] = [viewer(req)];
  const where: string[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if ((q.scope ?? 'find') === 'mine') {
    where.push(`x.relation IN ('organizer', 'player')`);
  } else {
    where.push(`x.lifecycle = 'scheduled' AND x.relation IN ('none', 'requested') AND x.approval_status = 'approved'`);
  }
  if (q.sportId && q.sportId !== 'all') {
    const sport = (await listSports()).find((s) => s.id === q.sportId);
    add((n) => `x.sport_id = ${n}`, sport?.dbId ?? -1);
  }
  if (q.skillLevel && q.skillLevel !== 'all') {
    add((n) => (q.skillLevel === 'Advanced' ? `x.skill_level IN (${n}, 'Expert')` : q.skillLevel === 'Intermediate' ? `coalesce(x.skill_level, 'Intermediate') = ${n}` : `x.skill_level = ${n}`), q.skillLevel);
  }
  if (q.region && q.region !== 'all') add((n) => `lower(trim(regexp_replace(x.city, '^.*,', ''))) = lower(${n})`, q.region);
  if (q.onlyWithSpots === 'true') where.push('x.players_count < x.max_players');
  if (q.search?.trim()) {
    add((n) => `concat_ws(' ', x.title, x.ground_name, x.city, x.sport_name, x.organizer_name) ILIKE ${n}`, `%${q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  }
  const base = `WITH x AS (${MATCH_SELECT}) SELECT * FROM x WHERE ${where.join(' AND ')}`;
  const { rows: count } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${base}) y`, params);
  const total = count[0]!.n;
  const pageSize = q.pageSize ?? 9;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  // Upcoming first (soonest first), then played or cancelled ones (most recent first).
  const { rows } = await pool.query<MatchRow>(
    `${base}
     ORDER BY (x.lifecycle = 'scheduled') DESC,
              CASE WHEN x.lifecycle = 'scheduled' THEN x.slot_date + x.start_time END ASC,
              x.slot_date + x.start_time DESC, x.match_id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  res.json({ data: rows.map(toSummary), page, pageSize, total, totalPages });
});

/** The viewer's own join requests, newest first, each with its match. */
matchesRouter.get('/requests/mine', async (req, res) => {
  const { rows } = await pool.query<MatchRow & { request_id: string; request_status: string; requested_at: Date }>(
    `WITH x AS (${MATCH_SELECT})
     SELECT x.*, jr.request_id, jr.request_status, jr.requested_at
       FROM join_requests jr JOIN x ON x.match_id = jr.match_id
      WHERE jr.user_id = $1 AND jr.request_status IN ('Pending', 'Accepted', 'Rejected')
      ORDER BY jr.requested_at DESC, jr.request_id DESC LIMIT 50`,
    [viewer(req)],
  );
  res.json(
    rows.map((r) => ({
      id: r.request_id,
      status: r.request_status === 'Accepted' ? 'accepted' : r.request_status === 'Rejected' ? 'rejected' : 'pending',
      createdAt: r.requested_at.toISOString(),
      match: toSummary(r),
    })),
  );
});

/** The viewer's upcoming bookings that could host a match, with the most players each court holds. */
matchesRouter.get('/eligible-bookings', requireRole(...PLAYERS), async (req, res) => {
  const { rows } = await pool.query<BookingRow & { capacity: number | null }>(
    `SELECT ${BOOKING_COLUMNS}, c.capacity ${BOOKING_FROM}
      WHERE b.user_id = $1 AND b.booking_status IN ('Pending', 'Confirmed') AND (s.slot_date + s.start_time) > app_now()
        AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.booking_id = b.booking_id AND m.match_status <> 'Cancelled')
      ORDER BY s.slot_date, s.start_time`,
    [viewer(req)],
  );
  res.json(rows.map((r) => ({ booking: toBooking(r), maxCapacity: Math.max(2, Math.min(r.capacity ?? 10, 50)) })));
});

/** Which of these bookings already have a live match. */
matchesRouter.get('/by-booking', async (req, res) => {
  const ids = String(req.query.booking_ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.length > 200 || ids.some((id) => !/^\d{1,18}$/.test(id))) throw badRequest('Booking ids are numbers, at most 200.');
  if (ids.length === 0) return res.json({});
  const { rows } = await pool.query<{ booking_id: string; match_id: string }>(
    `SELECT m.booking_id, m.match_id FROM matches m JOIN bookings b ON b.booking_id = m.booking_id
      WHERE m.booking_id = ANY($1::bigint[]) AND m.match_status <> 'Cancelled' AND b.user_id = $2`,
    [ids, viewer(req)],
  );
  res.json(Object.fromEntries(rows.map((r) => [r.booking_id, r.match_id])));
});

matchesRouter.get('/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Match');
  await settleDueBookings();
  res.json(await matchDetail(id, viewer(req)));
});

// ------------------------------------------------------------------ create and cancel
const createBody = z.object({
  bookingId: z.union([z.string(), z.number()]).transform(String),
  title: z.string().trim().min(3, 'Give the match a title between 3 and 60 characters.').max(60, 'Give the match a title between 3 and 60 characters.'),
  skillLevel: z.enum(SKILL_LEVELS as [string, ...string[]], { error: 'Choose a skill level.' }),
  maxPlayers: z.number({ error: 'Enter how many players the match needs.' }).int('Enter a whole number of players.'),
  description: z.string().trim().max(300, 'Keep the description under 300 characters.').default(''),
});

matchesRouter.post('/', requireRole(...PLAYERS), async (req, res) => {
  const me = viewer(req);
  const body = createBody.parse(req.body);
  const bookingId = parseId(body.bookingId, 'Booking');
  const matchId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ user_id: string; booking_status: string; started: boolean; capacity: number | null; approval_status: string }>(
      `SELECT b.user_id, b.booking_status, (s.slot_date + s.start_time) <= app_now() AS started, c.capacity, g.approval_status
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE b.booking_id = $1 FOR UPDATE OF b`,
      [bookingId],
    );
    const b = rows[0];
    if (!b) throw notFound('That booking no longer exists.');
    if (b.user_id !== me) throw forbidden('You can only create a match from your own booking.');
    if (b.booking_status !== 'Pending' && b.booking_status !== 'Confirmed') throw new HttpError(422, `A ${b.booking_status === 'Rejected' ? 'declined' : b.booking_status.toLowerCase()} booking can’t host a match.`);
    if (b.started) throw new HttpError(422, 'That session has already started.');
    const capacity = Math.max(2, Math.min(b.capacity ?? 10, 50));
    if (body.maxPlayers < 2 || body.maxPlayers > capacity) throw new HttpError(422, `Players must be between 2 and ${capacity}, the most this court holds.`);
    const { rowCount: taken } = await db.query(`SELECT 1 FROM matches WHERE booking_id = $1 AND match_status <> 'Cancelled'`, [bookingId]);
    if (taken) throw conflict('This booking already has a match.');

    const { rows: created } = await db.query<{ match_id: string }>(
      `INSERT INTO matches (booking_id, creator_id, title, description, max_players, min_players, skill_level, visibility, match_status)
       VALUES ($1, $2, $3, $4, $5, 2, $6, 'Public', 'Open') RETURNING match_id`,
      [bookingId, me, body.title.replace(/\s+/g, ' '), body.description || null, body.maxPlayers, body.skillLevel],
    );
    // The organizer plays too.
    await db.query(`INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, true, 'Active')`, [created[0]!.match_id, me]);
    return created[0]!.match_id;
  });
  res.status(201).json(await matchDetail(matchId, me));
  void onMatchCreated(matchId);
});

/** Cancels the match but keeps the court booking: the organizer still holds the court. */
matchesRouter.patch('/:id/cancel', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Match');
  await withTransaction(async (db) => {
    const m = await lockMatch(db, id, me);
    if (m.relation !== 'organizer') throw forbidden('Only the organizer can cancel this match.');
    requireScheduled(m);
    await db.query(`UPDATE matches SET match_status = 'Cancelled', cancelled_at = now(), cancel_reason = 'organizer', updated_at = CURRENT_TIMESTAMP WHERE match_id = $1`, [id]);
    await db.query(`UPDATE join_requests SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP WHERE match_id = $1 AND request_status = 'Pending'`, [id]);
    const { rows } = await db.query<{ user_id: string }>(`SELECT user_id FROM match_players WHERE match_id = $1 AND player_status = 'Active' AND user_id <> $2`, [id, me]);
    for (const p of rows) await notifyMatch(db, p.user_id, 'match', 'Match cancelled', `${m.organizer_name} cancelled ${m.title}.`, id);
  });
  res.json(await matchDetail(id, me));
});

// ------------------------------------------------------------------ joining
matchesRouter.post('/:id/requests', requireRole(...PLAYERS), joinLimiter, async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Match');
  const message = z.object({ message: z.string().trim().max(200).optional() }).strict().parse(req.body ?? {}).message || null;
  await withTransaction(async (db) => {
    const m = await lockMatch(db, id, me);
    requireScheduled(m);
    if (m.approval_status !== 'approved') throw notFound('This match is no longer available.');
    if (m.relation === 'organizer') throw new HttpError(422, 'You’re organising this match.');
    if (m.relation === 'player') throw conflict('You’re already in this match.');
    if (m.relation === 'requested') throw conflict('You’ve already asked to join this match.');
    const { rows: prior } = await db.query<{ request_status: string }>('SELECT request_status FROM join_requests WHERE match_id = $1 AND user_id = $2', [id, me]);
    if (prior[0]?.request_status === 'Rejected') throw conflict('The organizer declined your earlier request for this match.');
    if (m.players_count >= m.max_players) throw conflict('This match is full.');
    const clash = await clashFor(db, me, m);
    if (clash) throw conflict(clashMessage(clash, 'you'));

    const { rows } = await db.query<{ request_id: string }>(
      `INSERT INTO join_requests (match_id, user_id, message, request_status) VALUES ($1, $2, $3, 'Pending')
       ON CONFLICT (match_id, user_id) DO UPDATE SET request_status = 'Pending', message = $3, requested_at = CURRENT_TIMESTAMP, responded_at = NULL
       RETURNING request_id`,
      [id, me, message],
    );
    const { rows: who } = await db.query<{ name: string; score: number }>(`SELECT concat_ws(' ', first_name, last_name) AS name, coalesce(reliability_score, 80) AS score FROM users WHERE user_id = $1`, [me]);
    const warn = Number(who[0]!.score) < LOW_RELIABILITY ? ' Note: they have missed several games.' : '';
    await notifyMatch(db, m.creator_id, 'join_request', 'New join request', `${who[0]!.name} wants to join ${m.title}.${warn}`, id, rows[0]!.request_id);
  });
  res.status(201).json(await matchDetail(id, me));
});

/** The player withdraws their own pending request. */
matchesRouter.delete('/requests/:requestId', async (req, res) => {
  const requestId = parseId(req.params.requestId, 'Request');
  const { rows } = await pool.query<{ user_id: string; request_status: string }>('SELECT user_id, request_status FROM join_requests WHERE request_id = $1', [requestId]);
  const r = rows[0];
  if (!r || r.request_status === 'Cancelled') throw notFound('That request no longer exists.');
  if (r.user_id !== viewer(req)) throw forbidden('You can only withdraw your own requests.');
  if (r.request_status !== 'Pending') throw conflict(`This request was already ${r.request_status.toLowerCase()}.`);
  await pool.query(`UPDATE join_requests SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP WHERE request_id = $1 AND request_status = 'Pending'`, [requestId]);
  res.json({ success: true });
});

/** The organizer accepts or declines. Accepting adds the player, never past max_players. */
matchesRouter.patch('/requests/:requestId', async (req, res) => {
  const me = viewer(req);
  const requestId = parseId(req.params.requestId, 'Request');
  const { status } = z.object({ status: z.enum(['accepted', 'rejected'], { error: 'Choose accept or decline.' }) }).strict().parse(req.body);
  const matchId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ match_id: string; user_id: string; request_status: string }>(
      'SELECT match_id, user_id, request_status FROM join_requests WHERE request_id = $1',
      [requestId],
    );
    const r = rows[0];
    if (!r || r.request_status === 'Cancelled') throw notFound('That request no longer exists.');
    const m = await lockMatch(db, r.match_id, me);
    if (m.relation !== 'organizer') throw forbidden('Only the organizer can respond to join requests.');
    if (r.request_status !== 'Pending') throw conflict(`This request was already ${r.request_status.toLowerCase()}.`);
    requireScheduled(m);
    if (status === 'accepted') {
      if (m.players_count >= m.max_players) throw conflict('The match is full. Decline this request, or free up a spot first.');
      // Re-checked now: the player may have joined another match or booked a court since asking.
      const clash = await clashFor(db, r.user_id, m);
      if (clash) {
        const { rows: who } = await db.query<{ name: string }>(`SELECT first_name AS name FROM users WHERE user_id = $1`, [r.user_id]);
        throw conflict(`${clashMessage(clash, who[0]?.name ?? 'This player')} Decline the request instead.`);
      }
      await db.query(
        `INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')
         ON CONFLICT (match_id, user_id) DO UPDATE SET player_status = 'Active', joined_at = CURRENT_TIMESTAMP`,
        [m.match_id, r.user_id],
      );
    }
    await db.query(`UPDATE join_requests SET request_status = $2, responded_at = CURRENT_TIMESTAMP WHERE request_id = $1`, [requestId, status === 'accepted' ? 'Accepted' : 'Rejected']);
    // Joined through their request: an invitation still waiting for the same player is answered by that.
    if (status === 'accepted') {
      await db.query(`UPDATE match_invitations SET status = 'accepted', responded_at = now() WHERE match_id = $1 AND user_id = $2 AND status = 'pending'`, [m.match_id, r.user_id]);
      // That was the last spot: the other requests can no longer be accepted, so they lapse (and are told).
      if (m.players_count + 1 >= m.max_players) await expireJoinRequests(db, m.match_id);
    }
    await notifyMatch(
      db,
      r.user_id,
      'join_request',
      status === 'accepted' ? 'Request accepted' : 'Request declined',
      status === 'accepted'
        ? `${m.organizer_name} accepted your request to join ${m.title} (${describe(m)}).`
        : `${m.organizer_name} declined your request to join ${m.title}.`,
      m.match_id,
      requestId,
    );
    return m.match_id;
  });
  res.json(await matchDetail(matchId, me));
});

matchesRouter.delete('/:id/players/me', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Match');
  await withTransaction(async (db) => {
    const m = await lockMatch(db, id, me);
    if (m.relation === 'organizer') throw new HttpError(422, 'Organizers can’t leave their own match. Cancel the match instead.');
    if (m.relation !== 'player') throw conflict('You’re not in this match.');
    res.on('finish', () => void onMatchCreated(id)); // a spot opened: tell good fits nearby (never blocks this request)
    requireScheduled(m);
    await db.query(`UPDATE match_players SET player_status = 'Left' WHERE match_id = $1 AND user_id = $2`, [id, me]);
    // Leaving clears the old request, so they could ask again later.
    await db.query(`UPDATE join_requests SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP WHERE match_id = $1 AND user_id = $2`, [id, me]);
    const { rows } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await notifyMatch(db, m.creator_id, 'match', 'A player left', `${rows[0]!.name} left ${m.title}. There’s a spot open again.`, id);
  });
  res.json(await matchDetail(id, me));
});

// ------------------------------------------------------------------ attendance
async function checkAttendanceAllowed(db: PoolClient, m: MatchRow) {
  if (m.relation !== 'organizer') throw forbidden('Only the organizer can mark attendance.');
  if (m.lifecycle === 'cancelled') throw conflict('This match was cancelled, so there’s no attendance to mark.');
  if (m.lifecycle === 'scheduled') throw conflict('You can mark attendance once the match has been played.');
  const { rows } = await db.query<{ too_late: boolean }>(
    `SELECT ($1::date + $2::time) + make_interval(days => $3) < app_now() AS too_late`,
    [m.slot_date, m.end_time, ATTENDANCE_WINDOW_DAYS],
  );
  if (rows[0]!.too_late) throw conflict(`Attendance can only be recorded up to ${ATTENDANCE_WINDOW_DAYS} days after the match.`);
}

/** Records one player's attendance and keeps their reliability score and the penalty log in step. */
async function setMark(db: PoolClient, m: MatchRow, playerId: string, attended: boolean | null) {
  const { rows } = await db.query<{ match_player_id: string; attendance_status: string | null }>(
    `SELECT mp.match_player_id, a.attendance_status FROM match_players mp LEFT JOIN attendance a ON a.match_player_id = mp.match_player_id
      WHERE mp.match_id = $1 AND mp.user_id = $2 AND mp.player_status = 'Active'`,
    [m.match_id, playerId],
  );
  const mp = rows[0];
  if (!mp) throw notFound('That player wasn’t in this match.');
  if (playerId === m.creator_id) throw new HttpError(422, 'Your own attendance as organizer isn’t marked here.');
  const next = attended === null ? null : attended ? 'Present' : 'Absent';
  const was = mp.attendance_status === 'Late' ? 'Present' : mp.attendance_status === 'Pending' ? null : mp.attendance_status;
  if (was === next) return;

  const { rows: before } = await db.query<{ score: number }>('SELECT coalesce(reliability_score, 100) AS score FROM users WHERE user_id = $1', [playerId]);
  if (next === null) await db.query('DELETE FROM attendance WHERE match_player_id = $1', [mp.match_player_id]);
  else await db.query('SELECT 1 FROM mark_attendance($1, $2, NULL)', [mp.match_player_id, next]);
  const after = await refreshReliability(playerId, db);

  if (next === 'Absent' || was === 'Absent') {
    const scoreBefore = Number(before[0]!.score);
    await db.query(
      `INSERT INTO penalty_log (user_id, match_id, reason, score_before, score_after, delta, source) VALUES ($1, $2, $3, $4, $5, $6, 'organizer')`,
      [playerId, m.match_id, next === 'Absent' ? 'match_no_show' : 'match_no_show_reversed', scoreBefore, after, after - scoreBefore],
    );
    if (next === 'Absent') {
      await notifyMatch(db, playerId, 'match', 'Marked as a no-show', `${m.organizer_name} recorded that you didn’t turn up for ${m.title}. Your reliability score is now ${after}.`, m.match_id);
    } else {
      await notifyMatch(db, playerId, 'match', 'No-show removed', `${m.organizer_name} corrected your attendance for ${m.title}. Your reliability score is now ${after}.`, m.match_id);
    }
  }
}

matchesRouter.put('/:id/attendance/:playerId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Match');
  const playerId = parseId(req.params.playerId, 'Player');
  const { attended } = z.object({ attended: z.boolean().nullable() }).parse(req.body);
  await settleDueBookings();
  await withTransaction(async (db) => {
    const m = await lockMatch(db, id, me);
    await checkAttendanceAllowed(db, m);
    await setMark(db, m, playerId, attended);
  });
  res.json(await matchDetail(id, me));
});

/** Marks everyone not yet marked as present (individual marks can still be changed). */
matchesRouter.post('/:id/attendance/mark-all-present', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Match');
  await settleDueBookings();
  await withTransaction(async (db) => {
    const m = await lockMatch(db, id, me);
    await checkAttendanceAllowed(db, m);
    const { rows } = await db.query<{ user_id: string }>(
      `SELECT mp.user_id FROM match_players mp LEFT JOIN attendance a ON a.match_player_id = mp.match_player_id
        WHERE mp.match_id = $1 AND mp.player_status = 'Active' AND mp.user_id <> $2 AND (a.attendance_status IS NULL OR a.attendance_status = 'Pending')`,
      [id, m.creator_id],
    );
    if (rows.length === 0) throw conflict('Everyone has already been marked.');
    for (const p of rows) await setMark(db, m, p.user_id, true);
  });
  res.json(await matchDetail(id, me));
});
