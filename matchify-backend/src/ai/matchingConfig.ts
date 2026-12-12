/**
 * Smart player matching (6.5): every weight and threshold in one place. This is a weighted scoring rule, not a
 * trained model; the AI service's own models are separate and untouched by these values.
 */
/** Criterion weights (sum to 1). Used both for ranking players for a match and matches for a player. */
export const WEIGHTS = { location: 0.25, skill: 0.3, availability: 0.25, reliability: 0.2 };
/** Open matches starting within this many days are offered and announced. */
export const OPEN_MATCH_HORIZON_DAYS = 14;
/** Matches further than this from the player are never suggested to them (km). */
export const MAX_SUGGEST_RADIUS_KM = 25;
/** "A match near you" notifications: only good fits, at most this many players per match, per player per day. */
export const MATCH_FOUND_MIN_SCORE = 0.7;
export const MATCH_FOUND_MAX = 5;
export const MATCH_FOUND_DAILY_PER_USER = 2;
/** Join requests a player may send in 10 minutes. */
export const JOIN_REQUESTS_PER_10_MIN = 10;

export type ReliabilityTier = 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';
/** Coarse tier shown to other people instead of the exact score. Same bands as the reliability module. */
export const reliabilityTier = (score: number | null): ReliabilityTier =>
  score === null ? 'New' : score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Fair' : 'Low';
