import type { PaginatedResponse } from './api';

// Schema today: `teams` (name, captain_id, created_at) and `team_members` (team_id, player_id). Sport, stats, team join
// requests and captain invitations are NOT stored yet, so they are mocked and listed in docs/BACKEND_REQUIREMENTS.md.

export const MAX_TEAM_MEMBERS = 20;

export interface TeamStats {
  played: number;
  wins: number;
  losses: number;
  draws: number;
}

/** How the signed-in player relates to a team. */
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
  stats: TeamStats;
  /** Only filled in for the captain. */
  pendingRequestsCount: number;
}

export interface TeamMemberView {
  playerId: string;
  name: string;
  photoUrl?: string;
  isCaptain: boolean;
}

export interface TeamRequestView {
  id: string;
  playerId: string;
  playerName: string;
  createdAt: string;
}

export interface TeamInvitationView {
  id: string;
  playerId: string;
  playerName: string;
  createdAt: string;
}

export interface TeamDetail extends TeamSummary {
  createdAt: string;
  members: TeamMemberView[];
  /** Captain only: requests waiting for an answer, and invitations still open. */
  requests: TeamRequestView[];
  invitations: TeamInvitationView[];
  myRequestId?: string;
  myInvitationId?: string;
}

/** An invitation sent to the signed-in player. */
export interface MyTeamInvitation {
  id: string;
  createdAt: string;
  team: TeamSummary;
}

export interface MyTeamRequest {
  id: string;
  status: 'pending' | 'rejected';
  createdAt: string;
  team: TeamSummary;
}

export type TeamScope = 'mine' | 'find';

export interface TeamQuery {
  scope?: TeamScope;
  search?: string;
  sportId?: string;
  page?: number;
  pageSize?: number;
}

export type TeamListResult = PaginatedResponse<TeamSummary>;

export interface TeamInput {
  name: string;
  sportId: string;
}

export interface PlayerSearchResult {
  playerId: string;
  name: string;
  status: 'available' | 'member' | 'invited' | 'requested';
  /** Tells apart people with the same name without revealing their contact details, e.g. "ha•••@gmail.com". */
  hint?: string;
}
