import { findFacilities, searchQuery, type Summary } from '../venues/discovery.js';
import { pool } from '../db.js';
import { aiCall } from './client.js';
import { liveBooking } from '../bookings/eligibility.js';

/*
 * Facility recommendations for the home screen: the AI service ranks what Discover would show right now (hybrid
 * collaborative + content-based filtering). Without it, a content-only ranking stands in: the player's sports, distance
 * and a Bayesian rating. Either way the reasons are shown, so a suggestion is never a black box.
 */

export interface Recommendation {
  facility: Summary;
  reasons: string[];
  score: number;
}

const REASON_TEXT: Record<string, string> = {
  similar_players: 'Players like you book here',
  your_sport: 'Has your sport',
  nearby: 'Close to you',
  highly_rated: 'Highly rated',
  your_price: 'Your usual price range',
  popular: 'Popular on Matchify',
};

export async function recommendFor(userId: string, origin: { lat: number; lng: number } | null, n = 5): Promise<Recommendation[]> {
  const q = searchQuery.parse(origin ? { lat: String(origin.lat), lng: String(origin.lng) } : {});
  const candidates = (await findFacilities(q)).filter((f) => f.nextSlot !== undefined); // bookable now
  if (!candidates.length) return [];
  const byId = new Map(candidates.map((f) => [String(f.id), f]));
  const ai = await aiCall<{ recommendations: { ground_id: string; score: number; reasons: string[]; already_played: boolean }[] }>('/recommend/grounds', {
    user_id: userId,
    candidates: candidates.map((f) => ({ ground_id: String(f.id), distance_km: f.distanceKm ?? null })),
    top_n: n,
  });
  if (ai) {
    return ai.recommendations
      .filter((r) => byId.has(r.ground_id))
      .map((r) => ({ facility: byId.get(r.ground_id)!, score: r.score, reasons: [...(r.already_played ? ['You’ve played here'] : []), ...r.reasons.map((x) => REASON_TEXT[x] ?? x)].slice(0, 3) }));
  }
  // Fallback: content-based only.
  const { rows } = await pool.query<{ sport_name: string }>(
    `SELECT sp.sport_name FROM player_sports ps JOIN sports sp ON sp.sport_id = ps.sport_id WHERE ps.user_id = $1
     UNION SELECT sp.sport_name FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id
      WHERE b.user_id = $1 AND ${liveBooking('b')}`,
    [userId],
  );
  const liked = new Set(rows.map((r) => r.sport_name.toLowerCase()));
  return candidates
    .map((f) => {
      const sport = liked.size ? (f.sports.some((s) => liked.has(s.name.toLowerCase())) ? 1 : 0) : 0.5;
      const d = f.distanceKm;
      const near = d === undefined ? 0.5 : d <= 5 ? 1 : d <= 10 ? 0.5 : Math.max(0, 1 - d / 30);
      const rating = ((f.rating * f.reviewsCount + 4 * 5) / (f.reviewsCount + 5)) / 5;
      const reasons = [...(sport === 1 ? ['Has your sport'] : []), ...(d !== undefined && d <= 5 ? ['Close to you'] : []), ...(f.reviewsCount >= 3 && f.rating >= 4.3 ? ['Highly rated'] : [])];
      return { facility: f, score: 0.45 * sport + 0.3 * near + 0.25 * rating, reasons };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}
