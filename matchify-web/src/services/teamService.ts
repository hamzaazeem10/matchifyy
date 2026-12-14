import { api, ApiRequestError, isLive, mockDelay } from './api';
import { nameFor, notifyUser, playerDirectory } from './people';
import { sportsCatalog } from '@/data/sportsData';
import { demoProfiles } from '@/data/demoProfiles';
import { teamRecords } from '@/data/tournamentResults';
import { createSeedTeams } from '@/data/teamsData';
import type { SeedTeams, StoredTeam } from '@/data/teamsData';
import { MAX_TEAM_MEMBERS } from '@/types';
import type {
  AuthUser,
  MyTeamInvitation,
  MyTeamRequest,
  PlayerSearchResult,
  TeamDetail,
  TeamInput,
  TeamListResult,
  TeamQuery,
  TeamRelation,
  TeamSummary,
} from '@/types';


/** Live when VITE_LIVE_MODULES includes 'community' (or 'all'). */
const communityMock = () => !isLive('community');
// ---------------------------------------------------------------------------
// MOCK. Production rules over `teams` and `team_members`, plus storage the schema doesn't have yet (sport, stats,
// join requests, invitations; see docs/BACKEND_REQUIREMENTS.md). The ones that matter: only team captains create
// teams; names are unique; a team never exceeds its member cap; a player has at most one live request/invitation
// per team; only the captain decides who joins or is removed.
// ---------------------------------------------------------------------------

export const DEFAULT_TEAM_PAGE_SIZE = 9;

let store: SeedTeams | null = null;
function data(): SeedTeams {
  if (!store) store = createSeedTeams();
  return store;
}

const sportName = (id: string) => sportsCatalog.find((s) => s.id === id)?.name ?? 'Sport';

function summarize(team: StoredTeam, viewerId: string): TeamSummary {
  const members = data().members.filter((m) => m.team_id === team.id);
  const requests = data().requests.filter((r) => r.team_id === team.id);
  const invitations = data().invitations.filter((i) => i.team_id === team.id);
  const relation: TeamRelation =
    team.captain_id === viewerId
      ? 'captain'
      : members.some((m) => m.player_id === viewerId)
        ? 'member'
        : invitations.some((i) => i.player_id === viewerId)
          ? 'invited'
          : requests.some((r) => r.player_id === viewerId && r.status === 'pending')
            ? 'requested'
            : 'none';

  return {
    id: team.id,
    name: team.name,
    captainId: team.captain_id,
    captainName: nameFor(team.captain_id),
    sportId: team.sportId,
    sportName: sportName(team.sportId),
    membersCount: members.length,
    maxMembers: MAX_TEAM_MEMBERS,
    relation,
    stats: (() => {
      const extra = teamRecords.get(team.id); // games won or lost in tournaments this session
      return extra ? { ...team.stats, played: team.stats.played + extra.played, wins: team.stats.wins + extra.wins, losses: team.stats.losses + extra.losses } : { ...team.stats };
    })(),
    pendingRequestsCount: relation === 'captain' ? requests.filter((r) => r.status === 'pending').length : 0,
  };
}

function detail(team: StoredTeam, viewerId: string): TeamDetail {
  const summary = summarize(team, viewerId);
  const isCaptain = summary.relation === 'captain';
  return {
    ...summary,
    createdAt: team.created_at,
    members: data()
      .members.filter((m) => m.team_id === team.id)
      .map((m) => ({ playerId: m.player_id, name: nameFor(m.player_id), photoUrl: demoProfiles.photo(m.player_id), isCaptain: m.player_id === team.captain_id }))
      .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain) || a.name.localeCompare(b.name)),
    requests: isCaptain
      ? data()
          .requests.filter((r) => r.team_id === team.id && r.status === 'pending')
          .map((r) => ({ id: r.id, playerId: r.player_id, playerName: nameFor(r.player_id), createdAt: r.created_at }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [],
    invitations: isCaptain
      ? data()
          .invitations.filter((i) => i.team_id === team.id)
          .map((i) => ({ id: i.id, playerId: i.player_id, playerName: nameFor(i.player_id), createdAt: i.created_at }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [],
    myRequestId: data().requests.find((r) => r.team_id === team.id && r.player_id === viewerId && r.status === 'pending')?.id,
    myInvitationId: data().invitations.find((i) => i.team_id === team.id && i.player_id === viewerId)?.id,
  };
}

function findTeam(id: string): StoredTeam {
  const team = data().teams.find((t) => t.id === id);
  if (!team) throw new ApiRequestError('Team not found. It may have been disbanded.', 404);
  return team;
}

function requireCaptain(team: StoredTeam, viewer: AuthUser): void {
  if (team.captain_id !== viewer.id) throw new ApiRequestError('Only the team captain can do that.', 403);
}

function isFull(teamId: string): boolean {
  return data().members.filter((m) => m.team_id === teamId).length >= MAX_TEAM_MEMBERS;
}

function checkName(name: string, ignoreId?: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 3 || trimmed.length > 40) throw new ApiRequestError('Give the team a name between 3 and 40 characters.', 422);
  if (!/^[\p{L}\p{N} '&.-]+$/u.test(trimmed)) throw new ApiRequestError('Team names can use letters, numbers, spaces and - . & \' only.', 422);
  if (data().teams.some((t) => t.id !== ignoreId && t.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new ApiRequestError('A team with this name already exists. Please choose another.', 409);
  }
  return trimmed;
}

function checkSport(sportId: string): void {
  if (!sportsCatalog.some((s) => s.id === sportId)) throw new ApiRequestError('Choose a sport for the team.', 422);
}

export const teamService = {
  /** Mock-only: basic facts about a team, read synchronously by the tournament service. */
  peekTeam(id: string): { id: string; name: string; captainId: string; captainName: string; sportId: string } | undefined {
    const team = data().teams.find((t) => t.id === id);
    return team && { id: team.id, name: team.name, captainId: team.captain_id, captainName: nameFor(team.captain_id), sportId: team.sportId };
  },

  /** Mock-only: the ids of teams this person captains. */
  peekCaptainedTeams(playerId: string): string[] {
    return data().teams.filter((t) => t.captain_id === playerId).map((t) => t.id);
  },

  /** Mock-only: the sports of the teams a player is in. */
  peekTeamSports(playerId: string): string[] {
    const ids = new Set(data().members.filter((m) => m.player_id === playerId).map((m) => m.team_id));
    return data().teams.filter((t) => ids.has(t.id)).map((t) => t.sportId);
  },

  /** Mock-only: everyone in a team, the captain included. */
  peekMemberIds(teamId: string): string[] {
    return data().members.filter((m) => m.team_id === teamId).map((m) => m.player_id);
  },

  async list(query: TeamQuery, viewer: AuthUser): Promise<TeamListResult> {
    if (communityMock()) {
      const all = data().teams.map((t) => summarize(t, viewer.id));
      const scope = query.scope ?? 'find';
      const scoped = scope === 'mine' ? all.filter((t) => t.relation === 'captain' || t.relation === 'member') : all.filter((t) => t.relation === 'none' || t.relation === 'requested' || t.relation === 'invited');

      const needle = query.search?.trim().toLowerCase();
      const filtered = scoped
        .filter((t) => !query.sportId || query.sportId === 'all' || t.sportId === query.sportId)
        .filter((t) => !needle || [t.name, t.captainName, t.sportName].join(' ').toLowerCase().includes(needle))
        .sort((a, b) => (scope === 'mine' ? Number(b.relation === 'captain') - Number(a.relation === 'captain') : 0) || a.name.localeCompare(b.name));

      const pageSize = query.pageSize ?? DEFAULT_TEAM_PAGE_SIZE;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
      return mockDelay({ data: filtered.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages }, 400);
    }
    return api.get<TeamListResult>('/teams', { params: { ...query } });
  },

  async getById(id: string, viewer: AuthUser): Promise<TeamDetail> {
    if (communityMock()) return mockDelay(detail(findTeam(id), viewer.id), 350);
    return api.get<TeamDetail>(`/teams/${id}`);
  },

  async create(viewer: AuthUser, input: TeamInput): Promise<TeamDetail> {
    if (communityMock()) {
      if (viewer.role !== 'team_captain') throw new ApiRequestError('Only team captains can create teams.', 403);
      const name = checkName(input.name);
      checkSport(input.sportId);
      const team: StoredTeam = { id: `team_new_${Math.random().toString(36).slice(2, 8)}`, name, captain_id: viewer.id, created_at: new Date().toISOString(), sportId: input.sportId, stats: { played: 0, wins: 0, losses: 0, draws: 0 } };
      data().teams.push(team);
      data().members.push({ id: `tm_${team.id}_0`, team_id: team.id, player_id: viewer.id }); // the captain is a member too
      return mockDelay(detail(team, viewer.id), 500);
    }
    return api.post<TeamDetail>('/teams', input);
  },

  async update(viewer: AuthUser, id: string, input: TeamInput): Promise<TeamDetail> {
    if (communityMock()) {
      const team = findTeam(id);
      requireCaptain(team, viewer);
      const name = checkName(input.name, id);
      checkSport(input.sportId);
      team.name = name;
      team.sportId = input.sportId;
      return mockDelay(detail(team, viewer.id), 400);
    }
    return api.patch<TeamDetail>(`/teams/${id}`, input);
  },

  /** The captain closes the team: members, requests and invitations go with it, and members are told. */
  async disband(viewer: AuthUser, id: string): Promise<{ success: true }> {
    if (communityMock()) {
      const team = findTeam(id);
      requireCaptain(team, viewer);
      data()
        .members.filter((m) => m.team_id === id && m.player_id !== viewer.id)
        .forEach((m) => notifyUser(m.player_id, 'join_request', 'Team disbanded', `${team.name} has been disbanded by its captain.`, '/teams'));
      store = {
        teams: data().teams.filter((t) => t.id !== id),
        members: data().members.filter((m) => m.team_id !== id),
        requests: data().requests.filter((r) => r.team_id !== id),
        invitations: data().invitations.filter((i) => i.team_id !== id),
      };
      return mockDelay({ success: true }, 450);
    }
    return api.delete(`/teams/${id}`);
  },

  // ---- A player asking to join --------------------------------------------------------------------------

  async requestToJoin(viewer: AuthUser, teamId: string): Promise<TeamDetail> {
    if (communityMock()) {
      const team = findTeam(teamId);
      const summary = summarize(team, viewer.id);
      if (summary.relation === 'captain' || summary.relation === 'member') throw new ApiRequestError('You’re already on this team.', 409);
      if (summary.relation === 'invited') throw new ApiRequestError('This team has already invited you. Accept the invitation instead.', 409);
      const previous = data().requests.filter((r) => r.team_id === teamId && r.player_id === viewer.id);
      if (previous.some((r) => r.status === 'pending')) throw new ApiRequestError('You’ve already asked to join this team.', 409);
      if (previous.some((r) => r.status === 'rejected')) throw new ApiRequestError('The captain declined your earlier request to join this team.', 409);
      if (isFull(teamId)) throw new ApiRequestError('This team is full.', 409);

      data().requests.push({ id: `treq_new_${Math.random().toString(36).slice(2, 8)}`, team_id: teamId, player_id: viewer.id, status: 'pending', created_at: new Date().toISOString() });
      notifyUser(team.captain_id, 'join_request', 'New request to join your team', `${viewer.full_name} wants to join ${team.name}.`, `/teams/${teamId}`);
      return mockDelay(detail(team, viewer.id), 400);
    }
    return api.post<TeamDetail>(`/teams/${teamId}/requests`, {});
  },

  /** Withdraws the player's own pending request. */
  async withdrawRequest(viewer: AuthUser, requestId: string): Promise<{ success: true }> {
    if (communityMock()) {
      const request = data().requests.find((r) => r.id === requestId);
      if (!request) throw new ApiRequestError('That request no longer exists.', 404);
      if (request.player_id !== viewer.id) throw new ApiRequestError('You can only withdraw your own requests.', 403);
      if (request.status !== 'pending') throw new ApiRequestError('The captain has already answered this request.', 409);
      store = { ...data(), requests: data().requests.filter((r) => r.id !== requestId) };
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/teams/requests/${requestId}`);
  },

  async respondToRequest(viewer: AuthUser, requestId: string, decision: 'accepted' | 'rejected'): Promise<TeamDetail> {
    if (communityMock()) {
      const request = data().requests.find((r) => r.id === requestId);
      if (!request) throw new ApiRequestError('That request no longer exists.', 404);
      const team = findTeam(request.team_id);
      requireCaptain(team, viewer);
      if (request.status !== 'pending') throw new ApiRequestError('You’ve already answered this request.', 409);

      if (decision === 'accepted') {
        if (isFull(team.id)) throw new ApiRequestError(`The team is full (${MAX_TEAM_MEMBERS} members). Remove someone first, or decline this request.`, 409);
        data().members.push({ id: `tm_${request.id}`, team_id: team.id, player_id: request.player_id });
        store = { ...data(), requests: data().requests.filter((r) => r.id !== requestId) };
      } else {
        request.status = 'rejected';
      }
      notifyUser(request.player_id, 'join_request', decision === 'accepted' ? 'Welcome to the team' : 'Request declined', decision === 'accepted' ? `${nameFor(team.captain_id)} accepted you into ${team.name}.` : `${nameFor(team.captain_id)} declined your request to join ${team.name}.`, `/teams/${team.id}`);
      return mockDelay(detail(team, viewer.id), 400);
    }
    return api.patch<TeamDetail>(`/teams/requests/${requestId}`, { status: decision });
  },

  // ---- The captain inviting a player --------------------------------------------------------------------

  /** Captain-only search of people who could be invited. */
  async searchPlayers(viewer: AuthUser, teamId: string, query: string): Promise<PlayerSearchResult[]> {
    if (communityMock()) {
      const team = findTeam(teamId);
      requireCaptain(team, viewer);
      const needle = query.trim().toLowerCase();
      if (needle.length < 2) return mockDelay([], 150);

      const members = new Set(data().members.filter((m) => m.team_id === teamId).map((m) => m.player_id));
      const invited = new Set(data().invitations.filter((i) => i.team_id === teamId).map((i) => i.player_id));
      const requested = new Set(data().requests.filter((r) => r.team_id === teamId && r.status === 'pending').map((r) => r.player_id));
      const results = playerDirectory()
        .filter((p) => p.name.toLowerCase().includes(needle))
        .map((p): PlayerSearchResult => ({ ...p, status: members.has(p.playerId) ? 'member' : invited.has(p.playerId) ? 'invited' : requested.has(p.playerId) ? 'requested' : 'available' }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 8);
      return mockDelay(results, 250);
    }
    return api.get<PlayerSearchResult[]>(`/teams/${teamId}/player-search`, { params: { q: query } });
  },

  async invite(viewer: AuthUser, teamId: string, playerId: string): Promise<TeamDetail> {
    if (communityMock()) {
      const team = findTeam(teamId);
      requireCaptain(team, viewer);
      if (!playerDirectory().some((p) => p.playerId === playerId)) throw new ApiRequestError('That player couldn’t be found.', 404);
      if (data().members.some((m) => m.team_id === teamId && m.player_id === playerId)) throw new ApiRequestError('They’re already on your team.', 409);
      if (data().invitations.some((i) => i.team_id === teamId && i.player_id === playerId)) throw new ApiRequestError('You’ve already invited this player.', 409);
      if (data().requests.some((r) => r.team_id === teamId && r.player_id === playerId && r.status === 'pending')) throw new ApiRequestError('They’ve already asked to join. Accept their request instead.', 409);
      if (isFull(teamId)) throw new ApiRequestError(`Your team is full (${MAX_TEAM_MEMBERS} members).`, 409);

      data().invitations.push({ id: `tinv_new_${Math.random().toString(36).slice(2, 8)}`, team_id: teamId, player_id: playerId, invited_by: viewer.id, created_at: new Date().toISOString() });
      notifyUser(playerId, 'join_request', 'Team invitation', `${viewer.full_name} invited you to join ${team.name}.`, '/teams');
      return mockDelay(detail(team, viewer.id), 400);
    }
    return api.post<TeamDetail>(`/teams/${teamId}/invitations`, { player_id: playerId });
  },

  async cancelInvitation(viewer: AuthUser, invitationId: string): Promise<{ success: true }> {
    if (communityMock()) {
      const invitation = data().invitations.find((i) => i.id === invitationId);
      if (!invitation) throw new ApiRequestError('That invitation no longer exists.', 404);
      requireCaptain(findTeam(invitation.team_id), viewer);
      store = { ...data(), invitations: data().invitations.filter((i) => i.id !== invitationId) };
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/teams/invitations/${invitationId}`);
  },

  /** The teams a player is on (shown on their profile). */
  async listTeamsOf(playerId: string, viewer: AuthUser): Promise<TeamSummary[]> {
    if (communityMock()) {
      const ids = new Set(data().members.filter((m) => m.player_id === playerId).map((m) => m.team_id));
      return mockDelay(
        data()
          .teams.filter((t) => ids.has(t.id))
          .map((t) => summarize(t, viewer.id))
          .sort((a, b) => a.name.localeCompare(b.name)),
        300
      );
    }
    return api.get<TeamSummary[]>(`/players/${playerId}/teams`);
  },

  async listMyInvitations(viewer: AuthUser): Promise<MyTeamInvitation[]> {
    if (communityMock()) {
      const mine = data()
        .invitations.filter((i) => i.player_id === viewer.id)
        .map((i) => ({ id: i.id, createdAt: i.created_at, team: summarize(findTeam(i.team_id), viewer.id) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return mockDelay(mine, 350);
    }
    return api.get<MyTeamInvitation[]>('/teams/invitations/mine');
  },

  async listMyRequests(viewer: AuthUser): Promise<MyTeamRequest[]> {
    if (communityMock()) {
      const mine = data()
        .requests.filter((r) => r.player_id === viewer.id)
        .map((r) => ({ id: r.id, status: r.status, createdAt: r.created_at, team: summarize(findTeam(r.team_id), viewer.id) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return mockDelay(mine, 350);
    }
    return api.get<MyTeamRequest[]>('/teams/requests/mine');
  },

  /** The invited player answers. Accepting joins the team, and never past the member cap. */
  async respondToInvitation(viewer: AuthUser, invitationId: string, decision: 'accepted' | 'declined'): Promise<{ teamId: string }> {
    if (communityMock()) {
      const invitation = data().invitations.find((i) => i.id === invitationId);
      if (!invitation) throw new ApiRequestError('That invitation no longer exists.', 404);
      if (invitation.player_id !== viewer.id) throw new ApiRequestError('This invitation isn’t yours.', 403);
      const team = findTeam(invitation.team_id);

      if (decision === 'accepted') {
        if (isFull(team.id)) throw new ApiRequestError('Sorry, the team filled up before you answered.', 409);
        data().members.push({ id: `tm_${invitation.id}`, team_id: team.id, player_id: viewer.id });
        // Joining also settles any request of their own for the same team.
        store = { ...data(), requests: data().requests.filter((r) => !(r.team_id === team.id && r.player_id === viewer.id)) };
      }
      store = { ...data(), invitations: data().invitations.filter((i) => i.id !== invitationId) };
      notifyUser(team.captain_id, 'join_request', decision === 'accepted' ? 'Invitation accepted' : 'Invitation declined', `${viewer.full_name} ${decision === 'accepted' ? 'joined' : 'declined to join'} ${team.name}.`, `/teams/${team.id}`);
      return mockDelay({ teamId: team.id }, 400);
    }
    return api.patch(`/teams/invitations/${invitationId}`, { status: decision });
  },

  // ---- Leaving and removing -----------------------------------------------------------------------------

  async removeMember(viewer: AuthUser, teamId: string, playerId: string): Promise<TeamDetail> {
    if (communityMock()) {
      const team = findTeam(teamId);
      requireCaptain(team, viewer);
      if (playerId === team.captain_id) throw new ApiRequestError('The captain can’t be removed. Disband the team instead.', 422);
      if (!data().members.some((m) => m.team_id === teamId && m.player_id === playerId)) throw new ApiRequestError('That player isn’t on the team.', 404);
      store = { ...data(), members: data().members.filter((m) => !(m.team_id === teamId && m.player_id === playerId)) };
      notifyUser(playerId, 'join_request', 'Removed from team', `You were removed from ${team.name}.`, '/teams');
      return mockDelay(detail(team, viewer.id), 400);
    }
    return api.delete<TeamDetail>(`/teams/${teamId}/members/${playerId}`);
  },

  async leave(viewer: AuthUser, teamId: string): Promise<{ success: true }> {
    if (communityMock()) {
      const team = findTeam(teamId);
      if (team.captain_id === viewer.id) throw new ApiRequestError('Captains can’t leave their own team. Disband it instead.', 422);
      if (!data().members.some((m) => m.team_id === teamId && m.player_id === viewer.id)) throw new ApiRequestError('You’re not on this team.', 409);
      store = { ...data(), members: data().members.filter((m) => !(m.team_id === teamId && m.player_id === viewer.id)) };
      notifyUser(team.captain_id, 'join_request', 'A player left your team', `${viewer.full_name} left ${team.name}.`, `/teams/${teamId}`);
      return mockDelay({ success: true }, 400);
    }
    return api.delete(`/teams/${teamId}/members/me`);
  },
};
