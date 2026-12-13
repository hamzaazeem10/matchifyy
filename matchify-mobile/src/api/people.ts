import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Booking, MatchDetail, MatchSummary } from './types';

/*
 * Organizing matches (6.5), attendance and reliability (6.8), and reviews (6.12), as the website's Matches, Player
 * profile and venue pages use them. The API decides: only the organizer answers requests, invites and marks attendance;
 * only players who finished a booking review a venue; only players who played together review each other.
 */

const id = (value: string) => encodeURIComponent(value);

export const SKILL_LEVELS = ['Beginner', 'Intermediate', 'Advanced'] as const;

// ------------------------------------------------------------------ organizing matches
export const useEligibleBookings = () =>
  useQuery({ queryKey: ['matches', 'eligible'], queryFn: ({ signal }) => api.get<{ booking: Booking; maxCapacity: number }[]>('/matches/eligible-bookings', { signal }) });

export interface SuggestedPlayer {
  userId: string;
  name: string;
  skillLevel: string | null;
  reliabilityTier: 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';
  distanceKm: number | null;
  score: number;
  reasons: string[];
}
export const useSuggestedPlayers = (matchId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['match', matchId, 'suggested'],
    queryFn: ({ signal }) => api.get<{ players: SuggestedPlayer[] }>(`/matches/${id(matchId)}/suggested-players`, { signal }),
    enabled,
  });

function useMatchChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "this match is full" means the screen is out of date.
    onSettled: () => {
      for (const key of ['match', 'matches', 'dashboard', 'reliability', 'profile-of']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useCreateMatch = () =>
  useMatchChange((input: { bookingId: string; title: string; skillLevel: string; maxPlayers: number; description: string }) => api.post<MatchDetail>('/matches', input));
export const useAnswerJoinRequest = () =>
  useMatchChange(({ requestId, status }: { requestId: string; status: 'accepted' | 'rejected' }) => api.patch<MatchDetail>(`/matches/requests/${id(requestId)}`, { status }));
export const useInvitePlayer = () => useMatchChange(({ matchId, userId }: { matchId: string; userId: string }) => api.post(`/matches/${id(matchId)}/invitations`, { userId }));
export const useAnswerMatchInvitation = () =>
  useMatchChange(({ invitationId, status }: { invitationId: string; status: 'accepted' | 'declined' }) => api.patch(`/matches/invitations/${id(invitationId)}`, { status }));
export const useLeaveMatch = () => useMatchChange((matchId: string) => api.delete<MatchDetail>(`/matches/${id(matchId)}/players/me`));
export const useCancelMatch = () => useMatchChange((matchId: string) => api.patch<MatchDetail>(`/matches/${id(matchId)}/cancel`, {}));
export const useMarkPlayer = () =>
  useMatchChange(({ matchId, playerId, attended }: { matchId: string; playerId: string; attended: boolean | null }) =>
    api.put<MatchDetail>(`/matches/${id(matchId)}/attendance/${id(playerId)}`, { attended }),
  );
export const useMarkAllPresent = () => useMatchChange((matchId: string) => api.post<MatchDetail>(`/matches/${id(matchId)}/attendance/mark-all-present`, {}));

// ------------------------------------------------------------------ reliability
export interface MyReliability {
  score: number;
  tier: 'Excellent' | 'Good' | 'Fair' | 'Low';
  attended: number;
  noShows: number;
  lateCancellations: number;
  isNew: boolean;
  formula: string;
  suspendedUntil: string | null;
  history: { id: string; reason: string; delta: number; scoreAfter: number; at: string }[];
  tips: string[];
}
export const useMyReliability = () => useQuery({ queryKey: ['reliability'], queryFn: ({ signal }) => api.get<MyReliability>('/players/me/reliability', { signal }) });

// ------------------------------------------------------------------ player profiles and reviews
export interface PlayerProfile {
  id: string;
  name: string;
  memberSince: string;
  isSelf: boolean;
  skills: { sportId: string; sportName: string; level: string }[];
  stats: { matchesPlayed: number; attendanceRate: number | null; teamsCount: number };
  reliability: { score: number; tier: string; attended: number; noShows: number; reviewsCount: number; averageRating: number | null; isNew: boolean };
  recentMatches: { match: MatchSummary; attendance: 'present' | 'absent' | 'not_marked' }[];
  reviews: { id: string; reviewerId: string; reviewerName: string; rating: number; comment?: string; createdAt: string }[];
  reviewSummary: { average: number | null; count: number };
  canReview: { allowed: boolean; reason?: string };
}
export const usePlayerProfile = (playerId: string) =>
  useQuery({ queryKey: ['profile-of', playerId], queryFn: ({ signal }) => api.get<PlayerProfile>(`/players/${id(playerId)}`, { signal }) });

export function useReviewPlayer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, rating, comment }: { playerId: string; rating: number; comment: string }) => api.post(`/players/${id(playerId)}/reviews`, { rating, comment }),
    onSettled: () => client.invalidateQueries({ queryKey: ['profile-of'] }),
  });
}
export function useReviewVenue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ facilityId, rating, comment }: { facilityId: string; rating: number; comment: string }) => api.post(`/grounds/${id(facilityId)}/reviews`, { rating, comment }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['facility'] });
      void client.invalidateQueries({ queryKey: ['facilities'] });
    },
  });
}
