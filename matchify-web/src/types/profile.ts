import type { RoleName } from './entities';
import type { MatchSummary, SkillLevel } from './match';
import type { TeamSummary } from './team';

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

export interface ReviewInput {
  rating: number;
  comment: string;
}
