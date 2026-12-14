import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Facility } from './types';

/*
 * The AI features the website already has (module 6.14), read from the same API. The server answers with its trained
 * models when the AI service is running and with its rule-based answers otherwise; the app shows whichever comes back.
 * Nothing here changes how a score or a forecast is made.
 */

export type AiSource = 'model' | 'rules' | string;

export interface FacilityRecommendation {
  facility: Facility;
  reasons: string[];
  score: number;
}

export interface SlotSuggestion {
  slotId: string;
  facilityId: string;
  facilityName: string;
  area: string;
  courtId: string;
  courtName: string;
  sport: { id: string; name: string };
  date: string;
  startTime: string;
  endTime: string;
  price: number;
  distanceKm?: number;
  reasons: string[];
  available?: boolean;
}

export interface SlotSuggestionsResult {
  suggestions: SlotSuggestion[];
  hasRoutine: boolean;
}

export type InjuryLevel = 'Low' | 'Moderate' | 'High' | 'Critical';
export interface InjuryRisk {
  score: number;
  level: InjuryLevel;
  signals: { code: string; text: string }[];
  week: { sessions: number; hours: number; sports: string[] };
  advice: string | null;
}

export interface NoShowScore {
  bookingId: string;
  probability: number | null;
  level: 'Low' | 'Medium' | 'High' | 'Unknown';
  reasons: string[];
  source: AiSource;
  confirmed?: boolean;
}

export interface DemandWindow {
  dow: number;
  hour: number;
  label: string;
  offered: number;
  booked: number;
  fillRate: number;
}

export interface DemandInsights {
  facilityId: string;
  sufficiency: { level: 'none' | 'insufficient' | 'limited' | 'good'; pastSlots: number; daysOfHistory: number; note: string };
  overallFillRate: number | null;
  busiest: DemandWindow[];
  underused: DemandWindow[];
  limitations: string[];
}

export interface RevenueForecast {
  facilityId: string;
  source: AiSource;
  days: { date: string; confirmed: number; expected: number; low: number; high: number; openSlots: number; bookedSlots: number }[];
  total: { confirmed: number; expected: number; low: number; high: number };
  typicalPerDay: number | null;
  limitations: string[];
}

export type RivalTier = 'casual' | 'regular' | 'top';
export interface Rival {
  myTeam: { id: string; name: string; isCaptain: boolean };
  rival: { id: string; name: string; captainName: string; members: number };
  sport: { id: string; name: string };
  tier: RivalTier;
  active: boolean;
  record: { wins: number; losses: number; draws: number; played: number; close: number };
  lastPlayed: string;
  openChallengeId?: string;
  /** For the captain: a venue between both teams with times that suit; null when nothing is free. */
  suggestion?: { facilityId: string; facilityName: string; area: string; slots: SlotSuggestion[] } | null;
}
export type ChallengeStage = 'pending' | 'declined' | 'cancelled' | 'expired' | 'played' | 'awaiting_booking' | 'booked' | 'awaiting_result' | 'result_pending';
export interface Challenge {
  id: string;
  direction: 'outgoing' | 'incoming';
  myTeam: { id: string; name: string };
  rival: { id: string; name: string; captainName: string };
  sport: { id: string; name: string } | null;
  message: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired' | 'played';
  stage: ChallengeStage;
  proposedSlots: SlotSuggestion[];
  chosenSlot?: SlotSuggestion;
  result?: { myScore: number; rivalScore: number; recordedByMe: boolean };
  createdAt: string;
}
export type ChallengeAction =
  | { action: 'accept'; slotId: string }
  | { action: 'decline' | 'cancel' | 'confirm' | 'dispute' }
  | { action: 'result'; myScore: number; rivalScore: number };
export interface SavedTeams {
  savedAt: string | null;
  teams: { name: string; players: { userId: string; name: string }[] }[] | null;
  /** Players who joined after the teams were saved. */
  unassigned: { userId: string; name: string }[];
  outOfDate: boolean;
}
export interface RivalsView {
  optedIn: boolean;
  teams: { id: string; name: string; isCaptain: boolean }[];
  rivals: Rival[];
  challenges: Challenge[];
  /** Teams that my teams blocked. */
  blocked?: { teamId: string; rival: { id: string; name: string } }[];
}

export interface BalancedPlayer {
  userId: string;
  name: string;
  skillLevel: string | null;
  strength: number;
  unknown: boolean;
}
export interface BalancedTeam {
  players: BalancedPlayer[];
  strength: number;
  average: number;
  unknownPlayers: number;
}
export interface TeamBalance {
  teams: [BalancedTeam, BalancedTeam];
  difference: number;
  evenness: number;
  verdict: 'Very even' | 'Even' | 'Uneven';
  explanation: string[];
}

const q = (s: string) => encodeURIComponent(s);

export const useRecommendations = () => useQuery({ queryKey: ['ai', 'recommendations'], queryFn: ({ signal }) => api.get<FacilityRecommendation[]>('/ai/recommendations', { signal }) });
export const useSlotSuggestions = () => useQuery({ queryKey: ['ai', 'slot-suggestions'], queryFn: ({ signal }) => api.get<SlotSuggestionsResult>('/ai/slot-suggestions', { signal }) });
export const useAlternatives = (slotId: string, enabled: boolean) =>
  useQuery({ queryKey: ['ai', 'alternatives', slotId], queryFn: ({ signal }) => api.get<SlotSuggestion[]>('/ai/alternatives', { signal, params: { slot_id: slotId } }), enabled });
export const useInjuryRisk = (slotId: string, enabled: boolean) =>
  useQuery({ queryKey: ['ai', 'injury', slotId], queryFn: ({ signal }) => api.get<InjuryRisk>('/ai/injury-risk', { signal, params: { slot_id: slotId } }), enabled, retry: false });
export const useNoShowRisk = (bookingId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['ai', 'no-show', bookingId],
    queryFn: ({ signal }) => api.get<NoShowScore[]>('/ai/no-show', { signal, params: { booking_ids: bookingId } }).then((r) => r[0] ?? null),
    enabled,
    retry: false,
  });
export const useDemandInsights = (facilityId: string | null) =>
  useQuery({ queryKey: ['ai', 'demand', facilityId], queryFn: ({ signal }) => api.get<DemandInsights>('/ai/demand/insights', { signal, params: { ground_id: facilityId! } }), enabled: !!facilityId });
export const useRevenueForecast = (facilityId: string | null) =>
  useQuery({ queryKey: ['ai', 'revenue', facilityId], queryFn: ({ signal }) => api.get<RevenueForecast>('/ai/revenue/forecast', { signal, params: { ground_id: facilityId!, days: 7 } }), enabled: !!facilityId });
export const useRivals = () => useQuery({ queryKey: ['ai', 'rivals'], queryFn: ({ signal }) => api.get<RivalsView>('/rivals', { signal }) });
/** One row of the rivalry leaderboard (GET /rivals/leaderboard, optionally for one venue). */
export interface RivalryRow {
  rank: number;
  teamA: { id: string; name: string };
  teamB: { id: string; name: string };
  sport: string;
  played: number;
  record: { winsA: number; winsB: number; draws: number };
  lastPlayed: string;
  tier: RivalTier;
}
/** A player met on the other side of saved pickup-match teams (GET /rivals/players). */
export interface PlayerRival {
  player: { id: string; name: string };
  sport: string;
  played: number;
  lastPlayed: string;
  tier: RivalTier;
  active: boolean;
  mutual: boolean;
}
export const usePlayerRivals = () =>
  useQuery({ queryKey: ['ai', 'rivals', 'players'], queryFn: ({ signal }) => api.get<PlayerRival[]>('/rivals/players', { signal }), retry: false });
export const useVenueRivalries = (facilityId: string) =>
  useQuery({
    queryKey: ['ai', 'rivals', 'venue', facilityId],
    queryFn: ({ signal }) => api.get<RivalryRow[]>('/rivals/leaderboard', { signal, params: { facility_id: facilityId } }),
    retry: false,
  });
export const useTeamSuggestion = (matchId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['ai', 'teams', matchId],
    queryFn: ({ signal }) => api.get<{ players: number; balance: TeamBalance }>(`/matches/${q(matchId)}/teams/suggestion`, { signal }).then((r) => r.balance),
    enabled,
    retry: false,
    // Only asked for again by the button: a refetch must never undo the organizer's own swaps.
    staleTime: Infinity,
  });

// ------------------------------------------------------------------ rivals and rematches (14.6)
function useRivalChange<Args>(change: (args: Args) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "that time is no longer available" means the screen is out of date.
    onSettled: () => client.invalidateQueries({ queryKey: ['ai', 'rivals'] }),
  });
}
export const useChallenge = () => useRivalChange((input: { teamId: string; rivalTeamId: string; slotIds: string[]; message?: string }) => api.post('/rivals/challenges', input));
export const useActOnChallenge = () => useRivalChange(({ id, ...action }: { id: string } & ChallengeAction) => api.patch(`/rivals/challenges/${q(id)}`, action));
export const useBlockRival = () => useRivalChange((input: { teamId: string; rivalTeamId: string }) => api.post('/rivals/blocks', input));
export const useUnblockRival = () => useRivalChange(({ teamId, rivalTeamId }: { teamId: string; rivalTeamId: string }) => api.delete(`/rivals/blocks/${q(teamId)}/${q(rivalTeamId)}`));
export const useRivalOptIn = () => useRivalChange((optIn: boolean) => api.put('/rivals/opt-in', { optIn }));

// ------------------------------------------------------------------ balanced teams (14.7)
interface Split {
  matchId: string;
  teamA: string[];
  teamB: string[];
}
export const useSavedTeams = (matchId: string, enabled: boolean) =>
  useQuery({ queryKey: ['match', matchId, 'teams'], queryFn: ({ signal }) => api.get<SavedTeams>(`/matches/${q(matchId)}/teams`, { signal }), enabled, retry: false });
/** How even a split arranged by hand is. Nothing is saved. */
export function useEvaluateTeams() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ matchId, teamA, teamB }: Split) => api.post<{ balance: TeamBalance }>(`/matches/${q(matchId)}/teams/evaluate`, { teamA, teamB }),
    onSuccess: ({ balance }, { matchId }) => client.setQueryData(['ai', 'teams', matchId], balance),
  });
}
export function useSaveTeams() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ matchId, teamA, teamB }: Split) => api.put<SavedTeams>(`/matches/${q(matchId)}/teams`, { teamA, teamB }),
    onSettled: (_saved, _error, { matchId }) => client.invalidateQueries({ queryKey: ['match', matchId, 'teams'] }),
  });
}
