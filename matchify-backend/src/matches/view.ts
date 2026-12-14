import { pool, type Queryable } from '../db.js';
import { notFound } from '../errors.js';
import { sportSlug } from '../sports.js';
import { hhmm } from '../venues/access.js';
import { parseLocation } from '../venues/discovery.js';
import { reference } from '../bookings/view.js';
import { photoUrl } from '../media/images.js';

export type SkillLevel = 'Beginner' | 'Intermediate' | 'Advanced';
export const SKILL_LEVELS: SkillLevel[] = ['Beginner', 'Intermediate', 'Advanced'];
export type Lifecycle = 'scheduled' | 'completed' | 'cancelled';
export type Relation = 'organizer' | 'player' | 'requested' | 'none';

/** The web app knows three levels; "Expert" (allowed by the table) shows as Advanced. */
export const webSkill = (db: string | null): SkillLevel => (db === 'Beginner' ? 'Beginner' : db === 'Advanced' || db === 'Expert' ? 'Advanced' : 'Intermediate');

/**
 * Every match with what the screens need, from the viewer's point of view ($1 = viewer id).
 * lifecycle: cancelled (match or its booking), completed (played, or its session has ended), otherwise scheduled.
 */
export const MATCH_SELECT = `
  SELECT m.match_id, m.title, m.description, m.skill_level, m.max_players, m.match_status, m.creator_id, m.created_at, m.cancel_reason,
         b.booking_id, b.booking_status, s.slot_date, s.start_time, s.end_time,
         c.court_name, c.capacity, sp.sport_name, c.sport_id, g.ground_id, g.ground_name, g.city, g.approval_status, g.latitude, g.longitude,
         concat_ws(' ', u.first_name, u.last_name) AS organizer_name,
         (SELECT count(*) FROM match_players mp WHERE mp.match_id = m.match_id AND mp.player_status = 'Active')::int AS players_count,
         (SELECT count(*) FROM join_requests jr WHERE jr.match_id = m.match_id AND jr.request_status = 'Pending')::int AS pending_count,
         CASE
           WHEN m.match_status = 'Cancelled' OR b.booking_status IN ('Cancelled', 'Rejected') THEN 'cancelled'
           WHEN m.match_status = 'Completed' OR (s.slot_date + s.end_time) <= app_now() THEN 'completed'
           ELSE 'scheduled'
         END AS lifecycle,
         CASE
           WHEN m.creator_id = $1 THEN 'organizer'
           WHEN EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.match_id AND mp.user_id = $1 AND mp.player_status = 'Active') THEN 'player'
           WHEN EXISTS (SELECT 1 FROM join_requests jr WHERE jr.match_id = m.match_id AND jr.user_id = $1 AND jr.request_status = 'Pending') THEN 'requested'
           ELSE 'none'
         END AS relation
    FROM matches m
    JOIN bookings b ON b.booking_id = m.booking_id
    JOIN slots s ON s.slot_id = b.slot_id
    JOIN courts c ON c.court_id = s.court_id
    JOIN grounds g ON g.ground_id = c.ground_id
    JOIN sports sp ON sp.sport_id = c.sport_id
    JOIN users u ON u.user_id = m.creator_id`;

export interface MatchRow {
  match_id: string;
  title: string;
  description: string | null;
  skill_level: string | null;
  max_players: number;
  match_status: string;
  creator_id: string;
  created_at: Date;
  cancel_reason: string | null;
  booking_id: string;
  booking_status: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  court_name: string;
  capacity: number | null;
  sport_name: string;
  sport_id: number;
  ground_id: string;
  ground_name: string;
  city: string;
  approval_status: string;
  latitude: string | null;
  longitude: string | null;
  organizer_name: string;
  players_count: number;
  pending_count: number;
  lifecycle: Lifecycle;
  relation: Relation;
}

export function toSummary(r: MatchRow) {
  const { area, region } = parseLocation(r.city);
  return {
    id: r.match_id,
    title: r.title,
    sportId: sportSlug(r.sport_name),
    sportName: r.sport_name,
    facilityId: r.ground_id,
    facilityName: r.ground_name,
    area,
    region,
    ...(r.latitude != null && r.longitude != null ? { location: { lat: Number(r.latitude), lng: Number(r.longitude) } } : {}),
    courtName: r.court_name,
    date: r.slot_date,
    startTime: hhmm(r.start_time),
    endTime: hhmm(r.end_time),
    organizerId: r.creator_id,
    organizerName: r.organizer_name,
    skillLevel: webSkill(r.skill_level),
    maxPlayers: r.max_players,
    playersCount: r.players_count,
    spotsLeft: Math.max(0, r.max_players - r.players_count),
    lifecycle: r.lifecycle,
    relation: r.relation,
    pendingRequestsCount: r.relation === 'organizer' ? r.pending_count : 0,
  };
}
export type MatchSummaryDto = ReturnType<typeof toSummary>;

export async function loadMatchRow(matchId: string, viewerId: string, db: Queryable = pool): Promise<MatchRow> {
  const { rows } = await db.query<MatchRow>(`${MATCH_SELECT} WHERE m.match_id = $2`, [viewerId, matchId]);
  if (!rows[0]) throw notFound('Match not found. It may have been removed.');
  return rows[0];
}

/** The full match page: players with attendance, and (for the organizer) every join request. */
export async function matchDetail(matchId: string, viewerId: string, db: Queryable = pool) {
  const r = await loadMatchRow(matchId, viewerId, db);
  const summary = toSummary(r);
  const { rows: players } = await db.query<{ user_id: string; name: string; joined_at: Date; attendance_status: string | null; profile_picture: string | null }>(
    `SELECT mp.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, u.profile_picture, mp.joined_at, a.attendance_status
       FROM match_players mp JOIN users u ON u.user_id = mp.user_id
       LEFT JOIN attendance a ON a.match_player_id = mp.match_player_id
      WHERE mp.match_id = $1 AND mp.player_status = 'Active'
      ORDER BY mp.joined_at, mp.match_player_id`,
    [matchId],
  );
  const { rows: requests } = await db.query<{ request_id: string; user_id: string; name: string; request_status: string; requested_at: Date }>(
    `SELECT jr.request_id, jr.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, jr.request_status, jr.requested_at
       FROM join_requests jr JOIN users u ON u.user_id = jr.user_id
      WHERE jr.match_id = $1 AND jr.request_status IN ('Pending', 'Accepted', 'Rejected')
      ORDER BY jr.requested_at DESC, jr.request_id DESC`,
    [matchId],
  );
  const mine = requests.find((q) => q.user_id === viewerId && q.request_status === 'Pending');
  const isOrganizer = r.relation === 'organizer';
  const { rows: invitations } = await db.query<{ invitation_id: string; user_id: string; name: string; status: string; created_at: Date }>(
    `SELECT mi.invitation_id, mi.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, mi.status, mi.created_at
       FROM match_invitations mi JOIN users u ON u.user_id = mi.user_id
      WHERE mi.match_id = $1 AND ($2::boolean OR mi.user_id = $3) AND mi.status IN ('pending', 'accepted', 'declined')
      ORDER BY mi.created_at DESC`,
    [matchId, isOrganizer, viewerId],
  );
  const myInvitation = invitations.find((i) => i.user_id === viewerId && i.status === 'pending');

  return {
    ...summary,
    ...(r.description ? { description: r.description } : {}),
    bookingId: r.booking_id,
    bookingReference: reference(r.booking_id),
    players: players.map((p) => ({
      playerId: p.user_id,
      name: p.name,
      ...(photoUrl(p.profile_picture) ? { photoUrl: photoUrl(p.profile_picture) } : {}),
      isOrganizer: p.user_id === r.creator_id,
      joinedAt: p.joined_at.toISOString(),
      attendance: p.attendance_status === 'Present' || p.attendance_status === 'Late' ? 'present' : p.attendance_status === 'Absent' ? 'absent' : 'not_marked',
    })),
    requests: isOrganizer
      ? requests.map((q) => ({
          id: q.request_id,
          playerId: q.user_id,
          playerName: q.name,
          status: q.request_status === 'Accepted' ? 'accepted' : q.request_status === 'Rejected' ? 'rejected' : 'pending',
          createdAt: q.requested_at.toISOString(),
        }))
      : [],
    ...(mine ? { myRequestId: mine.request_id } : {}),
    ...(myInvitation && r.lifecycle === 'scheduled' ? { myInvitationId: myInvitation.invitation_id } : {}),
    invitations: isOrganizer
      ? invitations.map((i) => ({ id: i.invitation_id, playerId: i.user_id, playerName: i.name, status: i.status, createdAt: i.created_at.toISOString() }))
      : [],
    canMarkAttendance: isOrganizer && r.lifecycle === 'completed',
    ...(r.lifecycle === 'cancelled'
      ? { statusNote: r.cancel_reason === 'booking' || r.booking_status === 'Cancelled' || r.booking_status === 'Rejected' ? 'This match was cancelled because its court booking was cancelled.' : 'The organizer cancelled this match.' }
      : r.lifecycle === 'completed'
        ? { statusNote: 'This match has been played.' }
        : {}),
  };
}
