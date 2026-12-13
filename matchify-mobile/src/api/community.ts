import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Paginated } from './types';

/*
 * Teams (captains run them, players join) and tournaments (owners host them at their venues), proposal 6.6. The same
 * endpoints as the website's Teams and Tournaments pages. The API decides who may do what: only captains register teams,
 * only the hosting owner draws, schedules and scores, and an owner's tournament list holds only what they host.
 */

const id = (value: string) => encodeURIComponent(value);
const nextPage = (last: Paginated<unknown>) => (last.page < last.totalPages ? last.page + 1 : undefined);

// ------------------------------------------------------------------ tournaments
export type TournamentFormat = 'knockout' | 'league';
export type TournamentStatus = 'registration' | 'in_progress' | 'completed' | 'cancelled';
export const KNOCKOUT_SIZES = [4, 8, 16] as const;
export const LEAGUE_SIZES = [4, 6, 8, 10] as const;

export interface TournamentSummary {
  id: string;
  name: string;
  format: TournamentFormat;
  sportId: string;
  sportName: string;
  facilityId: string;
  facilityName: string;
  area: string;
  startDate: string;
  endDate: string;
  maxTeams: number;
  teamsCount: number;
  status: TournamentStatus;
  registrationOpen: boolean;
  championName?: string;
  relation: 'organizer' | 'registered' | 'none';
}

export interface BracketSide {
  teamId: string;
  teamName: string;
  seed: number;
}

export interface Fixture {
  id: string;
  round: number;
  slot: number;
  a: BracketSide | null;
  b: BracketSide | null;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  bye: boolean;
  /** "YYYY-MM-DDTHH:MM", Pakistan time. */
  scheduledAt?: string;
  state: 'pending' | 'ready' | 'completed';
}

export interface StandingRow {
  teamId: string;
  teamName: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalDifference: number;
  points: number;
}

export interface TournamentDetail extends TournamentSummary {
  description?: string;
  teams: { teamId: string; teamName: string; captainName: string; seed: number }[];
  rounds: { round: number; name: string; matches: Fixture[] }[] | null;
  standings?: StandingRow[];
  canCancel: boolean;
  champion?: { teamId: string; teamName: string };
  isOrganizer: boolean;
  generate: { allowed: boolean; reason?: string };
  registration: { allowed: boolean; reason?: string; eligibleTeams: { id: string; name: string }[]; myRegisteredTeams: { id: string; name: string }[] };
}

export interface TournamentInput {
  facilityId: string;
  sportId: string;
  name: string;
  format: TournamentFormat;
  startDate: string;
  endDate: string;
  maxTeams: number;
  description?: string;
}

export interface LeaderboardRow {
  rank: number;
  teamId: string;
  teamName: string;
  sportName: string;
  titles: number;
  tournaments: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalDifference: number;
}

export const useTournaments = (status: TournamentStatus | 'all') =>
  useInfiniteQuery({
    queryKey: ['tournaments', status],
    queryFn: ({ pageParam, signal }) => api.get<Paginated<TournamentSummary>>('/tournaments', { params: { status, page: pageParam, pageSize: 10 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });
export const useTournament = (tournamentId: string) =>
  useQuery({ queryKey: ['tournament', tournamentId], queryFn: ({ signal }) => api.get<TournamentDetail>(`/tournaments/${id(tournamentId)}`, { signal }) });
export const useLeaderboard = () => useQuery({ queryKey: ['tournaments', 'leaderboard'], queryFn: ({ signal }) => api.get<LeaderboardRow[]>('/tournaments/leaderboard', { signal }) });

function useTournamentChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "registration has closed" means the screen is out of date.
    onSettled: () => {
      for (const key of ['tournament', 'tournaments', 'teams', 'team']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}
export const useCreateTournament = () => useTournamentChange((input: TournamentInput) => api.post<TournamentDetail>('/tournaments', input));
export const useRegisterTeam = () => useTournamentChange(({ tournamentId, teamId }: { tournamentId: string; teamId: string }) => api.post<TournamentDetail>(`/tournaments/${id(tournamentId)}/teams`, { team_id: teamId }));
export const useWithdrawTeam = () => useTournamentChange(({ tournamentId, teamId }: { tournamentId: string; teamId: string }) => api.delete<TournamentDetail>(`/tournaments/${id(tournamentId)}/teams/${id(teamId)}`));
export const useDraw = () => useTournamentChange((tournamentId: string) => api.post<TournamentDetail>(`/tournaments/${id(tournamentId)}/bracket`, {}));
export const useCancelTournament = () => useTournamentChange((tournamentId: string) => api.patch<TournamentDetail>(`/tournaments/${id(tournamentId)}/cancel`, {}));
export const useScore = () =>
  useTournamentChange(({ tournamentId, fixtureId, scoreA, scoreB }: { tournamentId: string; fixtureId: string; scoreA: number; scoreB: number }) =>
    api.put<TournamentDetail>(`/tournaments/${id(tournamentId)}/fixtures/${id(fixtureId)}`, { score_a: scoreA, score_b: scoreB }),
  );
export const useMoveGame = () =>
  useTournamentChange(({ tournamentId, fixtureId, date, time }: { tournamentId: string; fixtureId: string; date: string; time: string }) =>
    api.put<TournamentDetail>(`/tournaments/${id(tournamentId)}/fixtures/${id(fixtureId)}/schedule`, { date, time }),
  );

// ------------------------------------------------------------------ teams
export const MAX_TEAM_MEMBERS = 20;
export type TeamRelation = 'captain' | 'member' | 'invited' | 'requested' | 'none';

export interface TeamSummary {
  id: string;
  name: string;
  captainId: string;
  captainName: string;
  sportId: string;
  sportName: string;
  membersCount: number;
  maxMembers: number;
  relation: TeamRelation;
  stats: { played: number; wins: number; losses: number; draws: number };
  pendingRequestsCount: number;
}

export interface TeamDetail extends TeamSummary {
  members: { playerId: string; name: string; isCaptain: boolean }[];
  requests: { id: string; playerId: string; playerName: string; createdAt: string }[];
  invitations: { id: string; playerId: string; playerName: string; createdAt: string }[];
  myRequestId?: string;
  myInvitationId?: string;
}

export interface PlayerSearchResult {
  playerId: string;
  name: string;
  status: 'available' | 'member' | 'invited' | 'requested';
  hint?: string;
}

export const useTeams = (scope: 'mine' | 'find') =>
  useInfiniteQuery({
    queryKey: ['teams', scope],
    queryFn: ({ pageParam, signal }) => api.get<Paginated<TeamSummary>>('/teams', { params: { scope, page: pageParam, pageSize: 10 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });
export const useTeam = (teamId: string) => useQuery({ queryKey: ['team', teamId], queryFn: ({ signal }) => api.get<TeamDetail>(`/teams/${id(teamId)}`, { signal }) });
export const useMyTeamInvitations = () =>
  useQuery({ queryKey: ['teams', 'invitations'], queryFn: ({ signal }) => api.get<{ id: string; createdAt: string; team: TeamSummary }[]>('/teams/invitations/mine', { signal }) });
export const usePlayerSearch = (teamId: string, q: string) =>
  useQuery({
    queryKey: ['team', teamId, 'search', q],
    queryFn: ({ signal }) => api.get<PlayerSearchResult[]>(`/teams/${id(teamId)}/player-search`, { params: { q }, signal }),
    enabled: q.trim().length >= 2,
  });

const useTeamChange = useTournamentChange;
export const useCreateTeam = () => useTeamChange((input: { name: string; sportId: string }) => api.post<TeamDetail>('/teams', input));
export const useAskToJoin = () => useTeamChange((teamId: string) => api.post<TeamDetail>(`/teams/${id(teamId)}/requests`, {}));
export const useWithdrawJoin = () => useTeamChange((requestId: string) => api.delete(`/teams/requests/${id(requestId)}`));
export const useAnswerRequest = () =>
  useTeamChange(({ requestId, status }: { requestId: string; status: 'accepted' | 'rejected' }) => api.patch<TeamDetail>(`/teams/requests/${id(requestId)}`, { status }));
export const useInvite = () => useTeamChange(({ teamId, playerId }: { teamId: string; playerId: string }) => api.post<TeamDetail>(`/teams/${id(teamId)}/invitations`, { player_id: playerId }));
export const useCancelInvitation = () => useTeamChange((invitationId: string) => api.delete(`/teams/invitations/${id(invitationId)}`));
export const useAnswerInvitation = () =>
  useTeamChange(({ invitationId, status }: { invitationId: string; status: 'accepted' | 'declined' }) => api.patch(`/teams/invitations/${id(invitationId)}`, { status }));
export const useRemoveMember = () => useTeamChange(({ teamId, playerId }: { teamId: string; playerId: string }) => api.delete(`/teams/${id(teamId)}/members/${id(playerId)}`));
export const useLeaveTeam = () => useTeamChange((teamId: string) => api.delete(`/teams/${id(teamId)}/members/me`));

export const statusTones = { registration: 'success', in_progress: 'brand', completed: 'neutral', cancelled: 'danger' } as const satisfies Record<TournamentStatus, string>;
export const statusLabels: Record<TournamentStatus, string> = { registration: 'Registration open', in_progress: 'In progress', completed: 'Finished', cancelled: 'Cancelled' };
