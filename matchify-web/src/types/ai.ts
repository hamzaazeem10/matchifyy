import type { DiscoverFacility } from './discovery';

/** Where an AI answer came from: the trained model, or the backend's rule-based stand-in while the AI service is down. */
export type AiSource = 'model' | 'estimate' | 'history';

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
  pricingRule?: string;
  distanceKm?: number;
  reasons: string[];
  /** Only on rematch challenges: whether the slot can still be booked. */
  available?: boolean;
}

export interface SlotSuggestionsResult {
  suggestions: SlotSuggestion[];
  hasRoutine: boolean;
}

export interface FacilityRecommendation {
  facility: DiscoverFacility;
  reasons: string[];
  score: number;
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
  probability: number;
  level: 'Low' | 'Medium' | 'High';
  reasons: string[];
  source: AiSource;
}

export interface DemandForecast {
  facilityId: string;
  source: AiSource;
  daily: { date: string; expectedBookings: number; booked: number; slots: number }[];
  /** dow: 1 = Monday … 7 = Sunday. score: chance a slot then gets booked (0–1). */
  heatmap: { dow: number; hour: number; score: number }[];
  typicalPerDay: number;
  surgeTomorrow: boolean;
  expectedTomorrow: number;
}

// ---------------------------------------------------------------- player matching
export interface SuggestedPlayer {
  userId: string;
  name: string;
  skillLevel: string | null;
  reliability: number;
  distanceKm: number | null;
  score: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
}

export interface SuggestedPlayersResult {
  players: SuggestedPlayer[];
  weights: { location: number; skill: number; availability: number; reliability: number };
  spotsLeft?: number;
}

export interface MatchInvitationView {
  id: string;
  playerId: string;
  playerName: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

// ---------------------------------------------------------------- rivals
export type RivalTier = 'casual' | 'regular' | 'top';

export interface RematchSuggestion {
  facilityId: string;
  facilityName: string;
  area: string;
  slots: SlotSuggestion[];
}

export interface Rival {
  myTeam: { id: string; name: string; isCaptain: boolean };
  rival: { id: string; name: string; captainName: string; members: number };
  sport: { id: string; name: string };
  tier: RivalTier;
  active: boolean;
  record: { wins: number; losses: number; draws: number; played: number; close: number };
  lastPlayed: string;
  openChallengeId?: string;
  suggestion?: RematchSuggestion | null;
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

export interface RivalsView {
  optedIn: boolean;
  teams: { id: string; name: string; isCaptain: boolean }[];
  rivals: Rival[];
  challenges: Challenge[];
}

export interface RivalryLeaderboardRow {
  rank: number;
  teamA: { id: string; name: string };
  teamB: { id: string; name: string };
  sport: string;
  played: number;
  record: { winsA: number; winsB: number; draws: number };
  lastPlayed: string;
  tier: RivalTier;
}

export type ChallengeAction =
  | { action: 'accept'; slotId: string }
  | { action: 'decline' }
  | { action: 'cancel' }
  | { action: 'counter'; slotIds: string[]; message?: string }
  | { action: 'result'; myScore: number; rivalScore: number }
  | { action: 'confirm' }
  | { action: 'dispute' };

// ---------------------------------------------------------------- assistant and support
export type HandoffCategory = 'general' | 'payment' | 'complaint' | 'safety' | 'account';

export interface AssistantAction {
  label: string;
  path?: string;
  say?: string;
  handoff?: { category: HandoffCategory; priority: 'low' | 'medium' | 'high' };
}

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  actions?: AssistantAction[];
  route?: 'script' | 'llm' | 'clarify' | 'fallback' | 'handoff';
  helpful?: boolean;
  createdAt: string;
}

export interface AssistantReply {
  conversationId: string;
  messages: AssistantMessage[];
  intent: string | null;
  route: AssistantMessage['route'];
}

export type TicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  category: string;
  status: TicketStatus;
  priority: 'low' | 'medium' | 'high';
  resolutionNote?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  /** Admins only. */
  user?: { id: string; name: string; email: string };
  transcript?: AssistantMessage[];
}

// ---------------------------------------------------------------- admin
export interface ModelVersion {
  model: string;
  version: string;
  trained_at: string;
  reason: string;
  data: Record<string, number | null>;
  metrics: { evaluated_on?: string; candidate?: Record<string, number | null> | null; live?: Record<string, number | null>; baseline?: Record<string, number | null> };
  promoted: boolean;
  decision: string;
}

export interface AiStatus {
  service: { configured: boolean; reachable: boolean; available: boolean };
  models: Record<string, { live_version: string | null; live: ModelVersion | null; history: ModelVersion[] }> | null;
  retraining: { status: string; started_at?: string; finished_at?: string; seconds?: number; results?: Record<string, { promoted: boolean; decision: string }>; errors?: Record<string, string> } | null;
  data: Record<string, number> | null;
  realDataTarget: Record<string, number> | null;
  llm: boolean;
  events: { kind: string; action: string; n: number }[];
  notifications: { kind: string; n: number }[];
  assistant: { questions: number; scripted: number; llm: number; unsure: number; helpful: number; unhelpful: number; handoffs: number; to_label: number };
  behaviour: { busiest_hour: number | null; busiest_day: number | null; avg_lead_hours: number | null; prepaid_share: number | null; repeat_share: number | null; noshow_rate: number | null };
}

export interface QuestionToLabel {
  id: string;
  text: string;
  guess: string | null;
  confidence: number | null;
  route: string | null;
  createdAt: string;
}
