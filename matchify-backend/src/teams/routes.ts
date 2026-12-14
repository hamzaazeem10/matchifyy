import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { listSports, sportSlug } from '../sports.js';
import { parseId } from '../venues/access.js';
import { photoUrl } from '../media/images.js';

/**
 * Teams. Rules: only team captains create teams; names are unique; a team never has more than MAX_MEMBERS;
 * a player has at most one open request or invitation per team; only the captain decides who joins or is removed.
 * Disbanding keeps the team's history (tournament results) but hides it and ends every membership.
 */
export const MAX_MEMBERS = 20;
export const teamsRouter = Router();
teamsRouter.use(requireAuth);

const viewer = (req: Request) => authOf(req).userId;

async function notifyTeam(db: Queryable, userId: string, title: string, message: string) {
  await db.query(`SELECT 1 FROM create_notification($1, 'join_request', $2, $3)`, [userId, title, message]);
}

export const TEAM_SELECT = `
  SELECT t.team_id, t.team_name, t.captain_id, t.created_at, t.is_active, sp.sport_name, t.sport_id,
         concat_ws(' ', cu.first_name, cu.last_name) AS captain_name,
         (SELECT count(*) FROM team_members tm WHERE tm.team_id = t.team_id AND tm.is_active)::int AS members_count,
         (SELECT count(*) FROM team_requests r WHERE r.team_id = t.team_id AND r.status = 'Pending')::int AS pending_count,
         CASE
           WHEN t.captain_id = $1 THEN 'captain'
           WHEN EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.team_id AND tm.user_id = $1 AND tm.is_active) THEN 'member'
           WHEN EXISTS (SELECT 1 FROM team_invitations i WHERE i.team_id = t.team_id AND i.user_id = $1 AND i.status = 'Pending') THEN 'invited'
           WHEN EXISTS (SELECT 1 FROM team_requests r WHERE r.team_id = t.team_id AND r.user_id = $1 AND r.status = 'Pending') THEN 'requested'
           ELSE 'none'
         END AS relation,
         (SELECT count(*) FROM tournament_matches g WHERE g.match_status = 'Completed' AND NOT g.is_bye AND t.team_id IN (g.team1_id, g.team2_id))::int AS played,
         (SELECT count(*) FROM tournament_matches g WHERE g.match_status = 'Completed' AND NOT g.is_bye AND g.winner_team_id = t.team_id)::int AS wins,
         (SELECT count(*) FROM tournament_matches g WHERE g.match_status = 'Completed' AND NOT g.is_bye AND g.winner_team_id IS NULL AND t.team_id IN (g.team1_id, g.team2_id))::int AS draws
    FROM teams t
    JOIN users cu ON cu.user_id = t.captain_id
    LEFT JOIN sports sp ON sp.sport_id = t.sport_id`;

export interface TeamRow {
  team_id: string;
  team_name: string;
  captain_id: string;
  created_at: Date;
  is_active: boolean;
  sport_name: string | null;
  sport_id: number | null;
  captain_name: string;
  members_count: number;
  pending_count: number;
  relation: 'captain' | 'member' | 'invited' | 'requested' | 'none';
  played: number;
  wins: number;
  draws: number;
}

export function toTeamSummary(r: TeamRow) {
  return {
    id: r.team_id,
    name: r.team_name,
    captainId: r.captain_id,
    captainName: r.captain_name,
    sportId: r.sport_name ? sportSlug(r.sport_name) : '',
    sportName: r.sport_name ?? 'Sport',
    membersCount: r.members_count,
    maxMembers: MAX_MEMBERS,
    relation: r.relation,
    stats: { played: r.played, wins: r.wins, draws: r.draws, losses: Math.max(0, r.played - r.wins - r.draws) },
    pendingRequestsCount: r.relation === 'captain' ? r.pending_count : 0,
  };
}

async function loadTeam(teamId: string, viewerId: string, db: Queryable = pool): Promise<TeamRow> {
  const { rows } = await db.query<TeamRow>(`${TEAM_SELECT} WHERE t.team_id = $2 AND t.is_active`, [viewerId, teamId]);
  if (!rows[0]) throw notFound('Team not found. It may have been disbanded.');
  return rows[0];
}

async function lockTeam(db: PoolClient, teamId: string, viewerId: string): Promise<TeamRow> {
  const { rowCount } = await db.query('SELECT 1 FROM teams WHERE team_id = $1 AND is_active FOR UPDATE', [teamId]);
  if (!rowCount) throw notFound('Team not found. It may have been disbanded.');
  return loadTeam(teamId, viewerId, db);
}

function requireCaptain(t: TeamRow) {
  if (t.relation !== 'captain') throw forbidden('Only the team captain can do that.');
}

export async function teamDetail(teamId: string, viewerId: string, db: Queryable = pool) {
  const t = await loadTeam(teamId, viewerId, db);
  const isCaptain = t.relation === 'captain';
  const { rows: members } = await db.query<{ user_id: string; name: string; profile_picture: string | null }>(
    `SELECT tm.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, u.profile_picture FROM team_members tm JOIN users u ON u.user_id = tm.user_id
      WHERE tm.team_id = $1 AND tm.is_active`,
    [teamId],
  );
  const { rows: requests } = await db.query<{ request_id: string; user_id: string; name: string; created_at: Date }>(
    `SELECT r.request_id, r.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, r.created_at
       FROM team_requests r JOIN users u ON u.user_id = r.user_id WHERE r.team_id = $1 AND r.status = 'Pending' ORDER BY r.created_at DESC`,
    [teamId],
  );
  const { rows: invitations } = await db.query<{ invitation_id: string; user_id: string; name: string; created_at: Date }>(
    `SELECT i.invitation_id, i.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, i.created_at
       FROM team_invitations i JOIN users u ON u.user_id = i.user_id WHERE i.team_id = $1 AND i.status = 'Pending' ORDER BY i.created_at DESC`,
    [teamId],
  );
  const myRequest = requests.find((r) => r.user_id === viewerId);
  const myInvitation = invitations.find((i) => i.user_id === viewerId);
  return {
    ...toTeamSummary(t),
    createdAt: t.created_at.toISOString(),
    members: members
      .map((m) => ({ playerId: m.user_id, name: m.name, ...(photoUrl(m.profile_picture) ? { photoUrl: photoUrl(m.profile_picture) } : {}), isCaptain: m.user_id === t.captain_id }))
      .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain) || a.name.localeCompare(b.name)),
    requests: isCaptain ? requests.map((r) => ({ id: r.request_id, playerId: r.user_id, playerName: r.name, createdAt: r.created_at.toISOString() })) : [],
    invitations: isCaptain ? invitations.map((i) => ({ id: i.invitation_id, playerId: i.user_id, playerName: i.name, createdAt: i.created_at.toISOString() })) : [],
    ...(myRequest ? { myRequestId: myRequest.request_id } : {}),
    ...(myInvitation ? { myInvitationId: myInvitation.invitation_id } : {}),
  };
}

// ------------------------------------------------------------------ lists
const listQuery = z.object({
  scope: z.enum(['mine', 'find']).optional(),
  search: z.string().max(100).optional(),
  sportId: z.string().max(60).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(), // larger asks are capped, not refused
});

teamsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const params: unknown[] = [viewer(req)];
  const where = ['x.is_active', (q.scope ?? 'mine') === 'mine' ? `x.relation IN ('captain', 'member')` : `x.relation NOT IN ('captain', 'member')`];
  if (q.sportId && q.sportId !== 'all') {
    const sport = (await listSports()).find((s) => s.id === q.sportId);
    params.push(sport?.dbId ?? -1);
    where.push(`x.sport_id = $${params.length}`);
  }
  if (q.search?.trim()) {
    params.push(`%${q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    where.push(`concat_ws(' ', x.team_name, x.captain_name, x.sport_name) ILIKE $${params.length}`);
  }
  const base = `WITH x AS (${TEAM_SELECT}) SELECT * FROM x WHERE ${where.join(' AND ')}`;
  const { rows: count } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${base}) y`, params);
  const total = count[0]!.n;
  const pageSize = q.pageSize ?? 9;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<TeamRow>(`${base} ORDER BY (x.relation = 'captain') DESC, lower(x.team_name), x.team_id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  res.json({ data: rows.map(toTeamSummary), page, pageSize, total, totalPages });
});

teamsRouter.get('/requests/mine', async (req, res) => {
  const { rows } = await pool.query<TeamRow & { request_id: string; status: string; req_created: Date }>(
    `WITH x AS (${TEAM_SELECT}) SELECT x.*, r.request_id, r.status, r.created_at AS req_created
       FROM team_requests r JOIN x ON x.team_id = r.team_id
      WHERE r.user_id = $1 AND r.status IN ('Pending', 'Rejected') AND x.is_active ORDER BY r.created_at DESC`,
    [viewer(req)],
  );
  res.json(rows.map((r) => ({ id: r.request_id, status: r.status === 'Rejected' ? 'rejected' : 'pending', createdAt: r.req_created.toISOString(), team: toTeamSummary(r) })));
});

teamsRouter.get('/invitations/mine', async (req, res) => {
  const { rows } = await pool.query<TeamRow & { invitation_id: string; inv_created: Date }>(
    `WITH x AS (${TEAM_SELECT}) SELECT x.*, i.invitation_id, i.created_at AS inv_created
       FROM team_invitations i JOIN x ON x.team_id = i.team_id
      WHERE i.user_id = $1 AND i.status = 'Pending' AND x.is_active ORDER BY i.created_at DESC`,
    [viewer(req)],
  );
  res.json(rows.map((r) => ({ id: r.invitation_id, createdAt: r.inv_created.toISOString(), team: toTeamSummary(r) })));
});

teamsRouter.get('/:id', async (req, res) => {
  res.json(await teamDetail(parseId(req.params.id, 'Team'), viewer(req)));
});

// ------------------------------------------------------------------ create, edit, disband
const teamBody = z.object({
  name: z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, ' '))
    .pipe(
      z
        .string()
        .min(3, 'Give the team a name between 3 and 40 characters.')
        .max(40, 'Give the team a name between 3 and 40 characters.')
        .regex(/^[\p{L}\p{N} '&.-]+$/u, 'Team names can use letters, numbers, spaces and - . & \' only.'),
    ),
  sportId: z.string({ error: 'Choose a sport for the team.' }).min(1, 'Choose a sport for the team.'),
});

async function checkTeamInput(db: Queryable, body: z.infer<typeof teamBody>, ignoreId?: string): Promise<number> {
  const sport = (await listSports(db)).find((s) => s.id === body.sportId);
  if (!sport) throw new HttpError(422, 'Choose a sport for the team.');
  const { rowCount } = await db.query(
    `SELECT 1 FROM teams WHERE lower(team_name) = lower($1) AND (is_active OR sport_id = $3) AND team_id IS DISTINCT FROM $2::bigint`,
    [body.name, ignoreId ?? null, sport.dbId],
  );
  if (rowCount) throw conflict('A team with this name already exists. Please choose another.');
  return sport.dbId;
}

teamsRouter.post('/', requireRole('team_captain'), async (req, res) => {
  const me = viewer(req);
  const body = teamBody.parse(req.body);
  const teamId = await withTransaction(async (db) => {
    const sportId = await checkTeamInput(db, body);
    const { rows } = await db.query<{ team_id: string }>('INSERT INTO teams (team_name, captain_id, sport_id) VALUES ($1, $2, $3) RETURNING team_id', [body.name, me, sportId]);
    await db.query(`INSERT INTO team_members (team_id, user_id, member_role, is_active) VALUES ($1, $2, 'Captain', true)`, [rows[0]!.team_id, me]);
    return rows[0]!.team_id;
  });
  res.status(201).json(await teamDetail(teamId, me));
});

teamsRouter.patch('/:id', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  const body = teamBody.parse(req.body);
  await withTransaction(async (db) => {
    const t = await lockTeam(db, id, me);
    requireCaptain(t);
    const sportId = await checkTeamInput(db, body, id);
    if (sportId !== t.sport_id) {
      const { rowCount } = await db.query(
        `SELECT 1 FROM tournament_teams tt JOIN tournaments tr ON tr.tournament_id = tt.tournament_id
          WHERE tt.team_id = $1 AND tt.registration_status = 'Approved' AND tr.tournament_status IN ('Open', 'Ongoing')`,
        [id],
      );
      if (rowCount) throw conflict('This team is in a tournament, so its sport can’t change until it ends.');
    }
    await db.query('UPDATE teams SET team_name = $2, sport_id = $3, updated_at = CURRENT_TIMESTAMP WHERE team_id = $1', [id, body.name, sportId]);
  });
  res.json(await teamDetail(id, me));
});

teamsRouter.delete('/:id', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  await withTransaction(async (db) => {
    const t = await lockTeam(db, id, me);
    requireCaptain(t);
    const { rowCount } = await db.query(
      `SELECT 1 FROM tournament_teams tt JOIN tournaments tr ON tr.tournament_id = tt.tournament_id
        WHERE tt.team_id = $1 AND tt.registration_status = 'Approved' AND tr.tournament_status = 'Ongoing'`,
      [id],
    );
    if (rowCount) throw conflict('This team is playing in a tournament. Disband it after the tournament ends.');
    // Leave tournaments that haven't started.
    await db.query(
      `UPDATE tournament_teams tt SET registration_status = 'Withdrawn' FROM tournaments tr
        WHERE tr.tournament_id = tt.tournament_id AND tt.team_id = $1 AND tr.tournament_status = 'Open'`,
      [id],
    );
    const { rows: members } = await db.query<{ user_id: string }>('SELECT user_id FROM team_members WHERE team_id = $1 AND is_active AND user_id <> $2', [id, me]);
    await db.query('UPDATE team_members SET is_active = false WHERE team_id = $1', [id]);
    await db.query(`UPDATE team_requests SET status = 'Cancelled', responded_at = now() WHERE team_id = $1 AND status = 'Pending'`, [id]);
    await db.query(`UPDATE team_invitations SET status = 'Cancelled', responded_at = now() WHERE team_id = $1 AND status = 'Pending'`, [id]);
    await db.query('UPDATE teams SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE team_id = $1', [id]);
    for (const m of members) await notifyTeam(db, m.user_id, 'Team disbanded', `${t.team_name} has been disbanded by its captain.`);
  });
  res.json({ success: true });
});

// ------------------------------------------------------------------ requests to join
teamsRouter.post('/:id/requests', requireRole('player', 'team_captain'), async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  await withTransaction(async (db) => {
    const t = await lockTeam(db, id, me);
    if (t.relation === 'captain' || t.relation === 'member') throw conflict('You’re already on this team.');
    if (t.relation === 'invited') throw conflict('This team has already invited you. Accept the invitation instead.');
    if (t.relation === 'requested') throw conflict('You’ve already asked to join this team.');
    const { rows: prior } = await db.query<{ status: string }>('SELECT status FROM team_requests WHERE team_id = $1 AND user_id = $2', [id, me]);
    if (prior[0]?.status === 'Rejected') throw conflict('The captain declined your earlier request to join this team.');
    if (t.members_count >= MAX_MEMBERS) throw conflict('This team is full.');
    await db.query(
      `INSERT INTO team_requests (team_id, user_id) VALUES ($1, $2)
       ON CONFLICT (team_id, user_id) DO UPDATE SET status = 'Pending', created_at = now(), responded_at = NULL`,
      [id, me],
    );
    const { rows } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await notifyTeam(db, t.captain_id, 'New team request', `${rows[0]!.name} wants to join ${t.team_name}.`);
  });
  res.status(201).json(await teamDetail(id, me));
});

teamsRouter.delete('/requests/:requestId', async (req, res) => {
  const id = parseId(req.params.requestId, 'Request');
  const { rows } = await pool.query<{ user_id: string; status: string }>('SELECT user_id, status FROM team_requests WHERE request_id = $1', [id]);
  const r = rows[0];
  if (!r || r.status === 'Cancelled') throw notFound('That request no longer exists.');
  if (r.user_id !== viewer(req)) throw forbidden('You can only withdraw your own requests.');
  if (r.status !== 'Pending') throw conflict('The captain has already answered this request.');
  await pool.query(`UPDATE team_requests SET status = 'Cancelled', responded_at = now() WHERE request_id = $1 AND status = 'Pending'`, [id]);
  res.json({ success: true });
});

async function addMember(db: PoolClient, teamId: string, userId: string) {
  await db.query(
    `INSERT INTO team_members (team_id, user_id, member_role, is_active) VALUES ($1, $2, 'Player', true)
     ON CONFLICT (team_id, user_id) DO UPDATE SET is_active = true, member_role = 'Player', joined_at = CURRENT_TIMESTAMP`,
    [teamId, userId],
  );
  // Joining settles any other open request or invitation for the same team.
  await db.query(`UPDATE team_requests SET status = 'Accepted', responded_at = now() WHERE team_id = $1 AND user_id = $2 AND status = 'Pending'`, [teamId, userId]);
  await db.query(`UPDATE team_invitations SET status = 'Accepted', responded_at = now() WHERE team_id = $1 AND user_id = $2 AND status = 'Pending'`, [teamId, userId]);
}

teamsRouter.patch('/requests/:requestId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.requestId, 'Request');
  const { status } = z.object({ status: z.enum(['accepted', 'rejected'], { error: 'Choose accept or decline.' }) }).parse(req.body);
  const teamId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ team_id: string; user_id: string; status: string }>('SELECT team_id, user_id, status FROM team_requests WHERE request_id = $1', [id]);
    const r = rows[0];
    if (!r || r.status === 'Cancelled') throw notFound('That request no longer exists.');
    const t = await lockTeam(db, r.team_id, me);
    requireCaptain(t);
    if (r.status !== 'Pending') throw conflict('You’ve already answered this request.');
    if (status === 'accepted') {
      if (t.members_count >= MAX_MEMBERS) throw conflict(`The team is full (${MAX_MEMBERS} members). Remove someone first, or decline this request.`);
      await addMember(db, t.team_id, r.user_id);
    } else {
      await db.query(`UPDATE team_requests SET status = 'Rejected', responded_at = now() WHERE request_id = $1`, [id]);
    }
    await notifyTeam(
      db,
      r.user_id,
      status === 'accepted' ? 'Welcome to the team' : 'Team request declined',
      status === 'accepted' ? `${t.captain_name} accepted you into ${t.team_name}.` : `${t.captain_name} declined your request to join ${t.team_name}.`,
    );
    return t.team_id;
  });
  res.json(await teamDetail(teamId, me));
});

// ------------------------------------------------------------------ invitations
teamsRouter.get('/:id/player-search', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  const t = await loadTeam(id, me);
  requireCaptain(t);
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json([]);
  const { rows } = await pool.query<{ user_id: string; name: string; email: string; status: 'available' | 'member' | 'invited' | 'requested' }>(
    `SELECT u.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, u.email,
            CASE
              WHEN EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = $1 AND tm.user_id = u.user_id AND tm.is_active) THEN 'member'
              WHEN EXISTS (SELECT 1 FROM team_invitations i WHERE i.team_id = $1 AND i.user_id = u.user_id AND i.status = 'Pending') THEN 'invited'
              WHEN EXISTS (SELECT 1 FROM team_requests r WHERE r.team_id = $1 AND r.user_id = u.user_id AND r.status = 'Pending') THEN 'requested'
              ELSE 'available'
            END AS status
       FROM users u
      WHERE u.is_active AND (concat_ws(' ', u.first_name, u.last_name) ILIKE $2 OR lower(u.email) = lower($3))
        AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id WHERE ur.user_id = u.user_id AND r.role_name IN ('Player', 'TeamCaptain', 'Team Captain'))
      ORDER BY name LIMIT 8`,
    [id, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`, q],
  );
  res.json(rows.map((r) => ({ playerId: r.user_id, name: r.name, status: r.status, hint: maskEmail(r.email) })));
});

teamsRouter.post('/:id/invitations', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  const playerId = parseId(String(z.object({ player_id: z.union([z.string(), z.number()]) }).parse(req.body).player_id), 'Player');
  await withTransaction(async (db) => {
    const t = await lockTeam(db, id, me);
    requireCaptain(t);
    const { rows: who } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1 AND is_active`, [playerId]);
    if (!who[0]) throw notFound('That player couldn’t be found.');
    const { rowCount: member } = await db.query('SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2 AND is_active', [id, playerId]);
    if (member) throw conflict('They’re already on your team.');
    const { rowCount: invited } = await db.query(`SELECT 1 FROM team_invitations WHERE team_id = $1 AND user_id = $2 AND status = 'Pending'`, [id, playerId]);
    if (invited) throw conflict('You’ve already invited this player.');
    const { rowCount: requested } = await db.query(`SELECT 1 FROM team_requests WHERE team_id = $1 AND user_id = $2 AND status = 'Pending'`, [id, playerId]);
    if (requested) throw conflict('They’ve already asked to join. Accept their request instead.');
    if (t.members_count >= MAX_MEMBERS) throw conflict(`Your team is full (${MAX_MEMBERS} members).`);
    await db.query('INSERT INTO team_invitations (team_id, user_id, invited_by) VALUES ($1, $2, $3)', [id, playerId, me]);
    await notifyTeam(db, playerId, 'Team invitation', `${t.captain_name} invited you to join ${t.team_name}.`);
  });
  res.status(201).json(await teamDetail(id, me));
});

teamsRouter.delete('/invitations/:invitationId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.invitationId, 'Invitation');
  const { rows } = await pool.query<{ team_id: string; status: string }>('SELECT team_id, status FROM team_invitations WHERE invitation_id = $1', [id]);
  if (!rows[0] || rows[0].status !== 'Pending') throw notFound('That invitation no longer exists.');
  requireCaptain(await loadTeam(rows[0].team_id, me));
  await pool.query(`UPDATE team_invitations SET status = 'Cancelled', responded_at = now() WHERE invitation_id = $1`, [id]);
  res.json({ success: true });
});

teamsRouter.patch('/invitations/:invitationId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.invitationId, 'Invitation');
  const { status } = z.object({ status: z.enum(['accepted', 'declined'], { error: 'Choose accept or decline.' }) }).parse(req.body);
  const teamId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ team_id: string; user_id: string; status: string }>('SELECT team_id, user_id, status FROM team_invitations WHERE invitation_id = $1', [id]);
    const inv = rows[0];
    if (!inv || inv.status !== 'Pending') throw notFound('That invitation no longer exists.');
    if (inv.user_id !== me) throw forbidden('This invitation isn’t yours.');
    const t = await lockTeam(db, inv.team_id, me);
    if (status === 'accepted') {
      if (t.members_count >= MAX_MEMBERS) throw conflict('Sorry, the team filled up before you answered.');
      await addMember(db, t.team_id, me);
    } else {
      await db.query(`UPDATE team_invitations SET status = 'Declined', responded_at = now() WHERE invitation_id = $1`, [id]);
    }
    const { rows: who } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await notifyTeam(db, t.captain_id, status === 'accepted' ? 'Invitation accepted' : 'Invitation declined', `${who[0]!.name} ${status === 'accepted' ? 'joined' : 'declined to join'} ${t.team_name}.`);
    return t.team_id;
  });
  res.json({ teamId });
});

// ------------------------------------------------------------------ leaving and removing
teamsRouter.delete('/:id/members/:playerId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Team');
  const leaving = req.params.playerId === 'me';
  const playerId = leaving ? me : parseId(req.params.playerId, 'Player');
  await withTransaction(async (db) => {
    const t = await lockTeam(db, id, me);
    if (leaving) {
      if (t.relation === 'captain') throw new HttpError(422, 'Captains can’t leave their own team. Disband it instead.');
      if (t.relation !== 'member') throw conflict('You’re not on this team.');
    } else {
      requireCaptain(t);
      if (playerId === t.captain_id) throw new HttpError(422, 'The captain can’t be removed. Disband the team instead.');
    }
    const { rowCount } = await db.query('UPDATE team_members SET is_active = false WHERE team_id = $1 AND user_id = $2 AND is_active', [id, playerId]);
    if (!rowCount) throw notFound('That player isn’t on the team.');
    // A past request no longer blocks them from asking again.
    await db.query(`UPDATE team_requests SET status = 'Cancelled', responded_at = now() WHERE team_id = $1 AND user_id = $2`, [id, playerId]);
    const { rows: who } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [playerId]);
    if (leaving) await notifyTeam(db, t.captain_id, 'A member left', `${who[0]!.name} left ${t.team_name}.`);
    else await notifyTeam(db, playerId, 'Removed from team', `${t.captain_name} removed you from ${t.team_name}.`);
  });
  if (leaving) return res.json({ success: true });
  res.json(await teamDetail(id, me));
});

/** "hamza.ali92@gmail.com" -> "ha•••92@gmail.com": tells apart people with the same name without exposing the address. */
export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return user.length <= 4 ? `${user.slice(0, 1)}•••@${domain}` : `${user.slice(0, 2)}•••${user.slice(-2)}@${domain}`;
}

/** GET /players/:id/teams, used by profiles. */
export async function teamsOf(playerId: string, viewerId: string) {
  const { rows } = await pool.query<TeamRow>(
    `WITH x AS (${TEAM_SELECT}) SELECT x.* FROM x JOIN team_members tm ON tm.team_id = x.team_id AND tm.user_id = $2 AND tm.is_active
      WHERE x.is_active ORDER BY lower(x.team_name)`,
    [viewerId, playerId],
  );
  return rows.map(toTeamSummary);
}
