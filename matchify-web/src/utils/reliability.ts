import type { ReliabilityBreakdown, ReliabilityTier } from '@/types';
import type { ReliabilityTierView } from '@/types/profile';

/** Bookings from players below this score are flagged for the owner (the proposal's threshold). */
export const LOW_RELIABILITY_THRESHOLD = 40;

export const RELIABILITY_RULES = {
  /** A new player is treated as if they had already turned up to 4 of their first 5 matches, so they start at 80. */
  priorAttended: 4,
  priorMatches: 5,
  /** A no-show counts double against the player. */
  noShowWeight: 2,
  /** Reviews nudge the score: (average rating - 3) x 4, so -8 .. +8. */
  reviewWeight: 4,
} as const;

const tierFor = (score: number): ReliabilityTier => (score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Fair' : 'Low');

/**
 * A transparent placeholder for the real reliability score (which is the backend's and the AI team's to define).
 * It is a smoothed attendance rate, so it separates reliable from unreliable players however many matches they've
 * played (a plain "+4 per match" saturates at 100 for everyone):
 *
 *   rate  = (attended + 4) / (attended + 2 x noShows + 5)
 *   score = round(100 x rate) + review adjustment, kept between 0 and 100
 */
export function computeReliability(input: { attended: number; noShows: number; ratings: number[] }): ReliabilityBreakdown {
  const { attended, noShows, ratings } = input;
  const { priorAttended, priorMatches, noShowWeight, reviewWeight } = RELIABILITY_RULES;
  const average = ratings.length > 0 ? ratings.reduce((t, r) => t + r, 0) / ratings.length : null;
  const reviewAdjustment = average === null ? 0 : (average - 3) * reviewWeight;
  const rate = (attended + priorAttended) / (attended + noShowWeight * noShows + priorMatches);
  const score = Math.max(0, Math.min(100, Math.round(100 * rate + reviewAdjustment)));
  return {
    score,
    tier: tierFor(score),
    attended,
    noShows,
    reviewsCount: ratings.length,
    averageRating: average === null ? null : Math.round(average * 10) / 10,
    isNew: attended + noShows + ratings.length === 0,
  };
}

/** True when a player is below the owner-warning threshold (the same rule that makes them pay up front). */
export const isLowReliability = (r?: ReliabilityBreakdown | ReliabilityTierView): boolean =>
  !!r && ('paysUpFront' in r ? r.paysUpFront : r.score < LOW_RELIABILITY_THRESHOLD);
