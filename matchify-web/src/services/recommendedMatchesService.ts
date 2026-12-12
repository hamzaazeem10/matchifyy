// Smart player matching (6.5): open games ranked for the signed-in player by a weighted rule (not machine learning).
// Live only with the community module; the demo build returns null and the section is hidden.
import { api, isLive } from './api';
import type { MatchSummary } from '@/types/match';

export type ReliabilityTier = 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';

export interface RecommendedMatch {
  match: MatchSummary;
  distanceKm: number | null;
  spotsLeft: number;
  organizer: { name: string; reliabilityTier: ReliabilityTier };
  score: number;
  compatibility: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
  notes: string[];
}

export interface RecommendedResult {
  source: 'rules';
  radiusKm: number;
  suspendedUntil: string | null;
  data: RecommendedMatch[];
}

export const recommendedMatchesService = {
  async list(params: { radiusKm?: number; limit?: number } = {}): Promise<RecommendedResult | null> {
    if (!isLive('community')) return null;
    return api.get<RecommendedResult>('/matches/recommended', {
      params: { limit: params.limit ?? 6, ...(params.radiusKm ? { radius_km: params.radiusKm } : {}) },
    });
  },
};
