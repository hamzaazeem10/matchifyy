import { api, ApiRequestError, isLive, mockDelay } from './api';
import { matchService } from './matchService';
import { nameFor, notifyUser, playerDirectory } from './people';
import { peekMySports } from './settingsService';
import { teamService } from './teamService';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { demoProfiles } from '@/data/demoProfiles';
import { mockCredentials } from '@/data/mockCredentials';
import { sportsCatalog } from '@/data/sportsData';
import { computeReliability } from '@/utils/reliability';
import { SKILL_LEVELS } from '@/types';
import type { AuthUser, DirectoryPlayer, DirectoryQuery, DirectoryResult, PlayerProfile, PlayerReviewView, PlayerSkill, ReliabilityBreakdown, ReviewEligibility, ReviewInput } from '@/types';
import type { ReliabilityTierView } from '@/types/profile';
import { LOW_RELIABILITY_THRESHOLD } from '@/utils/reliability';

// ---------------------------------------------------------------------------
// MOCK. Attendance and reviews are real tables (`attendance`, `player_reviews`); skill level and the reliability
// score are not stored, so they are derived here (see docs/BACKEND_REQUIREMENTS.md). Review rules: you can only review
// someone you've played a match with, never yourself, once per player.
// ---------------------------------------------------------------------------

interface StoredReview {
  id: string;
  player_id: string;
  reviewer_id: string;
  rating: number;
  comment?: string;
  created_at: string;
}

const COMMENTS = [
  'Always on time and great to play with.',
  'Fair, friendly and a strong team player.',
  'Good energy on court. Would happily play again.',
  'Turned up ready to go and kept the game fun.',
  'Solid player, communicates well.',
];
const UNRELIABLE = new Set(['usr_player_19', 'usr_player_17']);

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

let reviews: StoredReview[] | null = null;
function allReviews(): StoredReview[] {
  if (!reviews) {
    const seeded: StoredReview[] = [];
    PLAYER_POOL.forEach((name) => {
      const playerId = playerIdFor(name);
      const reviewers = PLAYER_POOL.filter((n) => n !== name).sort((a, b) => hash(`${playerId}${a}`) - hash(`${playerId}${b}`)).slice(0, hash(playerId) % 4); // 0-3 reviews each
      reviewers.forEach((reviewer, i) => {
        const roll = hash(`${playerId}${reviewer}`) % 100;
        const rating = UNRELIABLE.has(playerId) ? 2 + (roll % 2) : roll < 15 ? 3 : roll < 55 ? 4 : 5;
        seeded.push({
          id: `prev_${playerId}_${i}`,
          player_id: playerId,
          reviewer_id: playerIdFor(reviewer),
          rating,
          comment: COMMENTS[roll % COMMENTS.length],
          created_at: new Date(Date.now() - (5 + i * 11 + (roll % 7)) * 86_400_000).toISOString(),
        });
      });
    });
    reviews = seeded;
  }
  return reviews;
}

const reviewViews = (playerId: string): PlayerReviewView[] =>
  allReviews()
    .filter((r) => r.player_id === playerId)
    .map((r) => ({ id: r.id, reviewerId: r.reviewer_id, reviewerName: nameFor(r.reviewer_id), rating: r.rating, comment: r.comment, createdAt: r.created_at }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** The player's reliability right now, from their recorded attendance and the reviews they've received. */
function reliabilityOf(playerId: string): ReliabilityBreakdown {
  const history = matchService.getPlayerHistory(playerId);
  return computeReliability({ attended: history.attended, noShows: history.noShows, ratings: allReviews().filter((r) => r.player_id === playerId).map((r) => r.rating) });
}

function eligibility(viewerId: string, playerId: string): ReviewEligibility {
  if (viewerId === playerId) return { allowed: false, reason: 'This is your own profile.' };
  if (allReviews().some((r) => r.player_id === playerId && r.reviewer_id === viewerId)) return { allowed: false, reason: 'You’ve already reviewed this player.' };
  if (!matchService.havePlayedTogether(viewerId, playerId)) return { allowed: false, reason: 'You can review players after you’ve played a match with them.' };
  return { allowed: true };
}

/** Sports they actually play (from matches played, then their teams), each with a mock skill level. */
function skillsOf(playerId: string, matchesSports: string[], teamSports: string[]): PlayerSkill[] {
  const counts = new Map<string, number>();
  [...matchesSports, ...matchesSports, ...teamSports].forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([sportId]) => ({ sportId, sportName: sportsCatalog.find((s) => s.id === sportId)?.name ?? 'Sport', level: SKILL_LEVELS[hash(`${playerId}${sportId}`) % SKILL_LEVELS.length] }));
}

/** Demo: what they chose in Settings, else the sports they play. The profile and the Players page both use this. */
const demoSkillsOf = (playerId: string): PlayerSkill[] => peekMySports(playerId) ?? skillsOf(playerId, matchService.peekPlayedSports(playerId, 5), teamService.peekTeamSports(playerId));

/** When someone joined: seeded players have a history, and people who signed up in this session joined when they did. */
export function getMemberSince(playerId: string): string {
  if (/^usr_(player|captain|owner|admin)_\d+$/.test(playerId)) return new Date(Date.now() - (60 + (hash(playerId) % 500)) * 86_400_000).toISOString();
  return mockCredentials.findById(playerId)?.createdAt ?? new Date().toISOString();
}

export const DEFAULT_DIRECTORY_PAGE_SIZE = 12;

/** Demo photo: what they uploaded in this tab, or what their sign-in carries. */
const demoPhotoOf = (playerId: string, viewer: AuthUser) => demoProfiles.photo(playerId) ?? (playerId === viewer.id ? viewer.avatar_url : undefined);

export const profileService = {
  /** People who play, by sport (Players page). Only those who say which sports they play are listed. */
  async listPlayers(query: DirectoryQuery, viewer: AuthUser): Promise<DirectoryResult> {
    if (!isLive('community')) {
      const everyone = playerDirectory()
        .map((p) => ({ ...p, sports: demoSkillsOf(p.playerId) }))
        .filter((p) => p.sports.length > 0);
      const needle = query.search?.trim().toLowerCase();
      const sportId = query.sportId && query.sportId !== 'all' ? query.sportId : null;
      const level = query.level && query.level !== 'all' ? query.level : null;
      const matching: DirectoryPlayer[] = everyone
        .filter((p) => !needle || p.name.toLowerCase().includes(needle))
        .filter((p) => p.sports.some((s) => (!sportId || s.sportId === sportId) && (!level || s.level === level)))
        .map((p) => {
          const ratings = allReviews().filter((r) => r.player_id === p.playerId).map((r) => r.rating);
          return {
            id: p.playerId,
            name: p.name,
            photoUrl: demoPhotoOf(p.playerId, viewer),
            bio: demoProfiles.bio(p.playerId),
            isCaptain: teamService.peekCaptainedTeams(p.playerId).length > 0,
            sports: [...p.sports].sort((a, b) => Number(b.sportId === sportId) - Number(a.sportId === sportId)),
            matchesPlayed: matchService.getPlayerHistory(p.playerId).matchesPlayed,
            rating: ratings.length ? Math.round((ratings.reduce((t, r) => t + r, 0) / ratings.length) * 10) / 10 : null,
            reviewsCount: ratings.length,
          };
        })
        .sort((a, b) => b.matchesPlayed - a.matchesPlayed || a.name.localeCompare(b.name));
      const pageSize = query.pageSize ?? DEFAULT_DIRECTORY_PAGE_SIZE;
      const total = matching.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
      return mockDelay(
        {
          data: matching.slice((page - 1) * pageSize, page * pageSize),
          page,
          pageSize,
          total,
          totalPages,
          sports: sportsCatalog.map((s) => ({ sportId: s.id, sportName: s.name, players: everyone.filter((p) => p.sports.some((x) => x.sportId === s.id)).length })),
        },
        350
      );
    }
    return api.get<DirectoryResult>('/players', { params: { ...query } });
  },

  async getProfile(playerId: string, viewer: AuthUser): Promise<PlayerProfile> {
    if (!isLive('community')) {
      const known = PLAYER_POOL.some((n) => playerIdFor(n) === playerId) || !!mockCredentials.findById(playerId);
      if (!known) throw new ApiRequestError('Player not found.', 404);

      const [teams, recentMatches] = await Promise.all([teamService.listTeamsOf(playerId, viewer), matchService.listPlayerMatches(playerId, viewer, 5)]);
      const history = matchService.getPlayerHistory(playerId);
      const marks = history.attended + history.noShows;
      const reviewsOf = reviewViews(playerId);
      const average = reviewsOf.length > 0 ? Math.round((reviewsOf.reduce((t, r) => t + r.rating, 0) / reviewsOf.length) * 10) / 10 : null;

      return mockDelay(
        {
          id: playerId,
          name: nameFor(playerId),
          role: mockCredentials.findById(playerId)?.user.role,
          photoUrl: demoPhotoOf(playerId, viewer),
          bio: demoProfiles.bio(playerId),
          memberSince: getMemberSince(playerId),
          isSelf: playerId === viewer.id,
          skills: demoSkillsOf(playerId),
          stats: { matchesPlayed: history.matchesPlayed, attendanceRate: marks > 0 ? Math.round((history.attended / marks) * 100) : null, teamsCount: teams.length },
          reliability: reliabilityOf(playerId),
          teams,
          recentMatches,
          reviews: reviewsOf,
          reviewSummary: { average, count: reviewsOf.length },
          canReview: eligibility(viewer.id, playerId),
        },
        400
      );
    }
    return api.get<PlayerProfile>(`/players/${playerId}`);
  },

  async createReview(viewer: AuthUser, playerId: string, input: ReviewInput): Promise<PlayerReviewView[]> {
    if (!isLive('community')) {
      if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new ApiRequestError('Choose a rating from 1 to 5 stars.', 422);
      if (input.comment.length > 300) throw new ApiRequestError('Keep your review under 300 characters.', 422);
      const check = eligibility(viewer.id, playerId);
      if (!check.allowed) throw new ApiRequestError(check.reason ?? 'You can’t review this player.', check.reason?.includes('already') ? 409 : 403);

      allReviews().push({ id: `prev_new_${Math.random().toString(36).slice(2, 8)}`, player_id: playerId, reviewer_id: viewer.id, rating: input.rating, comment: input.comment.trim() || undefined, created_at: new Date().toISOString() });
      notifyUser(playerId, 'system', 'New review', `${viewer.full_name} left you a ${input.rating}-star review.`, `/players/${playerId}`);
      return mockDelay(reviewViews(playerId), 400);
    }
    return api.post<PlayerReviewView[]>(`/players/${playerId}/reviews`, input);
  },

  /** Mock-only: every player review, for admin moderation. */
  listAllReviews(): { id: string; playerId: string; reviewerId: string; rating: number; comment?: string; createdAt: string }[] {
    return allReviews().map((r) => ({ id: r.id, playerId: r.player_id, reviewerId: r.reviewer_id, rating: r.rating, comment: r.comment, createdAt: r.created_at }));
  },

  /** Moderation: an admin removes a player review (their reliability is recalculated without it). */
  async removeReview(admin: AuthUser, reviewId: string): Promise<{ success: true }> {
    if (!isLive('people')) {
      if (admin.role !== 'admin') throw new ApiRequestError('Only admins can remove reviews.', 403);
      if (!allReviews().some((r) => r.id === reviewId)) throw new ApiRequestError('That review no longer exists.', 404);
      reviews = allReviews().filter((r) => r.id !== reviewId);
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/admin/player-reviews/${reviewId}`);
  },

  /** Tier only, for owners and hosts looking at other players (the API never sends them the score). */
  async getReliabilityTiers(playerIds: string[]): Promise<Record<string, ReliabilityTierView>> {
    if (!isLive('people')) {
      const toView = (r: ReliabilityBreakdown): ReliabilityTierView => ({ reliabilityTier: r.tier, isNew: r.isNew, paysUpFront: r.score < LOW_RELIABILITY_THRESHOLD });
      return mockDelay(Object.fromEntries([...new Set(playerIds)].map((id) => [id, toView(reliabilityOf(id))])), 250);
    }
    return api.get<Record<string, ReliabilityTierView>>('/players/reliability', { params: { ids: playerIds.join(',') } });
  },

  /** Full breakdowns: the player's own, or any player's for admins. */
  async getReliabilityScores(playerIds: string[]): Promise<Record<string, ReliabilityBreakdown>> {
    if (!isLive('people')) {
      return mockDelay(Object.fromEntries([...new Set(playerIds)].map((id) => [id, reliabilityOf(id)])), 250);
    }
    return api.get<Record<string, ReliabilityBreakdown>>('/players/reliability', { params: { ids: playerIds.join(',') } });
  },
};
