import type { RoleName } from './entities';
import type { MatchSummary, SkillLevel } from './match';
import type { TeamSummary } from './team';
import type { PaginatedResponse } from './api';
import type { TournamentFormat, TournamentStatus } from './tournament';

// Schema today: `attendance` (match_id, player_id, attended) and `player_reviews` (player_id, reviewer_id, rating,
// comment). Skill level and the reliability score are NOT stored, so they are mocked / computed and listed in
// docs/BACKEND_REQUIREMENTS.md.

/** Attendance for a match. "Not marked" means there is simply no attendance row yet. */
export type PlayerAttendance = 'present' | 'absent' | 'not_marked';

export type ReliabilityTier = 'Excellent' | 'Good' | 'Fair' | 'Low';

/** What owners, hosts and other players get about someone else: the tier, never the score (6.5 pre-merge). */
export interface ReliabilityTierView {
  reliabilityTier: ReliabilityTier;
  isNew: boolean;
  /** Must pay up front (a booking rule, below 40); not the score itself. */
  paysUpFront: boolean;
}

export interface ReliabilityBreakdown {
  score: number; // 0-100
  tier: ReliabilityTier;
  attended: number;
  noShows: number;
  reviewsCount: number;
  averageRating: number | null;
  /** No attendance or reviews yet, so the score is just the starting value. */
  isNew: boolean;
}

export interface PlayerSkill {
  sportId: string;
  sportName: string;
  level: SkillLevel;
}

export interface PlayerReviewView {
  id: string;
  reviewerId: string;
  reviewerName: string;
  rating: number;
  comment?: string;
  createdAt: string;
}

export interface RecentMatchView {
  match: MatchSummary;
  attendance: PlayerAttendance;
}

export interface ReviewEligibility {
  allowed: boolean;
  reason?: string;
}

export interface PlayerProfile {
  id: string;
  name: string;
  role?: RoleName;
  /** An address an <img> can load (utils/media.ts), when they added a photo. */
  photoUrl?: string;
  bio?: string;
  memberSince: string; // ISO
  isSelf: boolean;
  skills: PlayerSkill[];
  stats: { matchesPlayed: number; attendanceRate: number | null; teamsCount: number };
  reliability: ReliabilityBreakdown;
  teams: TeamSummary[];
  recentMatches: RecentMatchView[];
  reviews: PlayerReviewView[];
  reviewSummary: { average: number | null; count: number };
  canReview: ReviewEligibility;
}

/** Someone in the player directory (GET /players): only what their public profile shows. */
export interface DirectoryPlayer {
  id: string;
  name: string;
  photoUrl?: string;
  bio?: string;
  isCaptain: boolean;
  sports: PlayerSkill[];
  matchesPlayed: number;
  rating: number | null;
  reviewsCount: number;
}

export interface DirectoryQuery {
  sportId?: string;
  level?: SkillLevel | 'all';
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface DirectoryResult extends PaginatedResponse<DirectoryPlayer> {
  /** How many players list each sport, whatever the filters. */
  sports: { sportId: string; sportName: string; players: number }[];
}

/** A tournament one of the player's teams entered, with how it went (GET /players/:id/tournaments). */
export interface TournamentHistoryItem {
  id: string;
  name: string;
  sportId: string;
  sportName: string;
  facilityName: string;
  startDate: string;
  endDate: string;
  format: TournamentFormat;
  status: TournamentStatus;
  teamId: string;
  teamName: string;
  champion: boolean;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  /** Knockout only: the furthest round they played. */
  lastRound?: string;
}

export interface ReviewInput {
  rating: number;
  comment: string;
}
