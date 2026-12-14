/*
 * The numbers behind the "How the AI works" page's calculators. They repeat the API's own rules, so what someone tries
 * here is what Matchify really does:
 *   match fit        matchify-backend/src/ai/matchingConfig.ts (WEIGHTS, TIER_VALUE) and matching.ts (skill, distance)
 *   training load    matchify-backend/src/ai/injury.ts (scoreSessions), without the rest-time signals
 *   no-show chance   matchify-backend/src/ai/predictions.ts (estimate), used when the trained model isn't available
 * Change them together; src/test/aiExplain.test.tsx checks the values.
 */

export const MATCH_WEIGHTS = { skill: 0.3, distance: 0.25, time: 0.25, reliability: 0.2 } as const;

export type SkillGap = 0 | 1 | 2;
export type Reliability = 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';
export const RELIABILITY_LEVELS: Reliability[] = ['Excellent', 'Good', 'Fair', 'Low', 'New'];
const RELIABILITY_VALUE: Record<Reliability, number> = { Excellent: 0.95, Good: 0.8, Fair: 0.6, Low: 0.3, New: 0.5 };
const SKILL_VALUE: Record<SkillGap, number> = { 0: 1, 1: 0.7, 2: 0.3 };

export interface MatchFitInput {
  skillGap: SkillGap;
  distanceKm: number;
  usualTime: boolean;
  reliability: Reliability;
}

/** Each part's share of the total, in points out of 100, and the total. */
export function matchFit(i: MatchFitInput) {
  const parts = {
    skill: MATCH_WEIGHTS.skill * SKILL_VALUE[i.skillGap],
    distance: MATCH_WEIGHTS.distance * (i.distanceKm <= 5 ? 1 : i.distanceKm <= 10 ? 0.5 : 0),
    time: MATCH_WEIGHTS.time * (i.usualTime ? 1 : 0.5),
    reliability: MATCH_WEIGHTS.reliability * RELIABILITY_VALUE[i.reliability],
  };
  const points = { skill: parts.skill * 100, distance: parts.distance * 100, time: parts.time * 100, reliability: parts.reliability * 100 };
  return { points, total: Math.round(points.skill + points.distance + points.time + points.reliability) };
}

export type LoadLevel = 'Low' | 'Moderate' | 'High' | 'Critical';
export interface LoadInput {
  sessions: number;
  mostInOneDay: number;
  /** Futsal, padel, basketball and squash count for more than cricket or badminton. */
  intense: boolean;
  over35: boolean;
}

export function trainingLoad({ sessions, mostInOneDay, intense, over35 }: LoadInput): { score: number; level: LoadLevel } {
  let score = 0;
  if (sessions > 3) score += (sessions - 3) * 7;
  if (sessions >= 10) score += 15;
  const day = Math.min(mostInOneDay, sessions);
  if (day > 2) score += 20 + (day - 3) * 10;
  if (intense) score *= 1.2;
  if (over35) score *= 1.15;
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, level: score > 80 ? 'Critical' : score > 60 ? 'High' : score > 30 ? 'Moderate' : 'Low' };
}

export interface NoShowInput {
  attended: number;
  missed: number;
  paidAhead: boolean;
  lastMinute: boolean;
}

/** The chance as a whole percentage, or null for someone with no record: no estimate rather than a guess. */
export function noShowChance({ attended, missed, paidAhead, lastMinute }: NoShowInput): number | null {
  const marked = attended + missed;
  if (marked === 0) return null;
  const rate = (missed + 0.2) / (marked + 2);
  const p = 0.05 + rate * 0.85 + (paidAhead ? 0 : 0.08) + (lastMinute ? 0.05 : 0);
  return Math.round(Math.max(0.02, Math.min(0.9, p)) * 100);
}
