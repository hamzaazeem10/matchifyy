import type { JoinRequestStatus } from './entities';
import type { BookingWithDetails } from './booking';
import type { PlayerAttendance } from './profile';
import type { PaginatedResponse } from './api';
import type { Region } from './discovery';

// The existing tables are `matches` (title, max_players, booking_id, sport_id), `match_players` and `join_requests`
// (pending | accepted | rejected). The organizer is the player who made the booking. Skill level and description are
// NOT in the schema yet, so they are mocked and listed in docs/BACKEND_REQUIREMENTS.md.

export type SkillLevel = 'Beginner' | 'Intermediate' | 'Advanced';
export const SKILL_LEVELS: SkillLevel[] = ['Beginner', 'Intermediate', 'Advanced'];

/** Derived, not stored: cancelled if its booking was cancelled (or the organizer cancelled it), completed once it has been played. */
export type MatchLifecycle = 'scheduled' | 'completed' | 'cancelled';

/** How the signed-in player relates to a match. */
export type MatchRelation = 'organizer' | 'player' | 'requested' | 'none';

export interface MatchSummary {
  id: string;
  title: string;
  sportId: string;
  sportName: string;
  facilityId: string;
  facilityName: string;
  area: string;
  region: Region;
  /** The venue's map position, when the owner has set it. */
  location?: { lat: number; lng: number };
  courtName: string;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  organizerId: string;
  organizerName: string;
  skillLevel: SkillLevel;
  maxPlayers: number;
  playersCount: number;
  spotsLeft: number;
  lifecycle: MatchLifecycle;
  relation: MatchRelation;
  /** Only filled in for the organizer. */
  pendingRequestsCount: number;
}

export interface MatchPlayerView {
  playerId: string;
  name: string;
  photoUrl?: string;
  isOrganizer: boolean;
  joinedAt: string; // ISO
  /** Only meaningful once the match has been played. */
  attendance: PlayerAttendance;
}

export interface MatchRequestView {
  id: string;
  playerId: string;
  playerName: string;
  status: JoinRequestStatus;
  createdAt: string; // ISO
}

export interface MatchDetail extends MatchSummary {
  description?: string;
  bookingId: string;
  bookingReference: string;
  players: MatchPlayerView[];
  /** The organizer sees every request; everyone else gets an empty list. */
  requests: MatchRequestView[];
  /** The signed-in player's own pending request, if any. */
  myRequestId?: string;
  /** An invitation from the organizer waiting for the signed-in player's answer. */
  myInvitationId?: string;
  /** The organizer sees who they invited. */
  invitations?: import('./ai').MatchInvitationView[];
  /** The organizer can mark who turned up, once the match has been played. */
  canMarkAttendance: boolean;
  /** Why the organizer or player can't act (e.g. the booking behind it was cancelled). */
  statusNote?: string;
}

export interface MyRequestView {
  id: string;
  status: JoinRequestStatus;
  createdAt: string;
  match: MatchSummary;
}

export type MatchScope = 'find' | 'mine';

export interface MatchQuery {
  scope?: MatchScope;
  search?: string;
  sportId?: string;
  skillLevel?: SkillLevel | 'all';
  region?: Region | 'all';
  onlyWithSpots?: boolean;
  page?: number;
  pageSize?: number;
}

export type MatchListResult = PaginatedResponse<MatchSummary>;

export interface CreateMatchInput {
  bookingId: string;
  title: string;
  skillLevel: SkillLevel;
  maxPlayers: number;
  description: string;
}

export interface MatchFilterState {
  search: string;
  sportId: string;
  skillLevel: SkillLevel | 'all';
  region: Region | 'all';
  onlyWithSpots: boolean;
}

/** A booking the player could turn into a match, with the most players its court holds. */
export interface EligibleBooking {
  booking: BookingWithDetails;
  maxCapacity: number;
}
