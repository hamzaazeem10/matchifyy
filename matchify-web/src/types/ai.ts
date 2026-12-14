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

// ---------------------------------------------------------------- ground recommendations (Phase 3)
export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

/** What the player asks for on the "For you" page. Anything left out is not a filter. */
export interface RecommendationQuery {
  sport?: string;
  city?: 'Islamabad' | 'Rawalpindi';
  /** An area id from the areas list, or the device's position (lat/lng). */
  area?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  maxPrice?: number;
  minRating?: number;
  amenities?: string[];
  indoor?: 'indoor' | 'outdoor';
  time?: TimeOfDay;
  includeFull?: boolean;
  page?: number;
  pageSize?: number;
}

export type ExplanationCode =
  | 'nearby' | 'sport' | 'budget' | 'usual_price' | 'rating' | 'amenities' | 'slots' | 'indoor' | 'outdoor'
  | 'played_here' | 'similar_players' | 'similar_venue' | 'popular';

export interface VenueRecommendation {
  facility: DiscoverFacility;
  score: number;
  /** 0-100, or null when nothing personal was known to match against. */
  matchScore: number | null;
  reasons: string[];
  explanations: { code: ExplanationCode; text: string }[];
  openSlots: number;
  openSlotsInTime: number | null;
  distanceKm?: number;
}

/** A sports place on the map near the player that is not on Matchify: never bookable. */
export interface NearbyPlace {
  id: string;
  name: string;
  city: 'Islamabad' | 'Rawalpindi';
  area: string | null;
  sports: string[];
  distanceKm: number;
  verification: 'verified' | 'partially_verified' | 'unverified';
  bookable: false;
  path: string;
}

export interface RecommendationResult {
  data: VenueRecommendation[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  location: { lat: number; lng: number; label: string; source: 'device' | 'area' | 'usual'; areaId?: string } | null;
  preferences: { sports: string[]; sportSource: 'asked' | 'profile' | null; usualPricePerHour: number | null; hasHistory: boolean };
  fullyBooked: number;
  nearbyUnlisted: { places: NearbyPlace[]; radiusKm: number; attribution: string } | null;
}

export interface RecommendationArea {
  id: string;
  name: string;
  city: 'Islamabad' | 'Rawalpindi';
  lat: number;
  lng: number;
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
  /** null when the player has no attendance record yet (level "Unknown"): no estimate rather than a guess. */
  probability: number | null;
  level: 'Low' | 'Medium' | 'High' | 'Unknown';
  reasons: string[];
  source: AiSource;
  /** The player has said they're coming ("I'm coming"). */
  confirmed?: boolean;
}

// ---------------------------------------------------------------- team balancing (Phase 7)
export interface BalancedPlayer {
  userId: string;
  name: string;
  skillLevel: string | null;
  strength: number;
  unknown: boolean;
  basis: string;
}

export interface TeamBalance {
  teams: [{ players: BalancedPlayer[]; strength: number; average: number; unknownPlayers: number }, { players: BalancedPlayer[]; strength: number; average: number; unknownPlayers: number }];
  difference: number;
  evenness: number;
  verdict: 'Very even' | 'Even' | 'Uneven';
  sizes: [number, number];
  method: string;
  repeatedPairs?: number;
  explanation: string[];
}

/** GET /matches/:id/teams: the organizer's confirmed teams, by name. */
export interface SavedTeams {
  savedAt: string | null;
  teams: { name: string; players: { userId: string; name: string }[] }[] | null;
  /** Players who joined after the teams were saved. */
  unassigned: { userId: string; name: string }[];
  outOfDate: boolean;
}

export interface DemandWindow {
  dow: number;
  hour: number;
  label: string;
  offered: number;
  booked: number;
  fillRate: number;
}

/** GET /ai/demand/insights: what a venue's own past slots show (Phase 6). */
export interface DemandInsights {
  facilityId: string;
  sufficiency: { level: 'none' | 'insufficient' | 'limited' | 'good'; pastSlots: number; daysOfHistory: number; note: string };
  overallFillRate: number | null;
  busiest: DemandWindow[];
  underused: DemandWindow[];
  bySport: { sport: string; offered: number; booked: number; fillRate: number; area: { venues: number; fillRate: number } | null }[];
  backtest: {
    status: 'evaluated' | 'insufficient_data';
    method: string;
    testDays: number;
    testSlots: number;
    brier?: { patterns: number; baseline: number };
    dailyMae?: { patterns: number; baseline: number };
    beatsBaseline?: boolean;
    reason?: string;
  };
  limitations: string[];
}

/** GET /ai/revenue/forecast: expected booking value for the coming days at one venue (owner/admin only). */
export interface RevenueForecast {
  facilityId: string;
  source: AiSource;
  days: { date: string; confirmed: number; expected: number; low: number; high: number; openSlots: number; bookedSlots: number }[];
  total: { confirmed: number; expected: number; low: number; high: number };
  typicalPerDay: number | null;
  backtest: { status: 'evaluated' | 'insufficient_data'; method: string; testDays: number; predicted?: number; actual?: number; dailyError?: number | null; reason?: string };
  limitations: string[];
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
  /** Coarse reliability band; organizers never receive the score itself (New = no attendance record yet). */
  reliabilityTier: 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';
  /** Whole km from the venue (0 = under 1 km); null when unknown. */
  distanceKm: number | null;
  score: number;
  compatibility?: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
  /** What isn't known about the player (no skill level, area or attendance record). */
  notes?: string[];
  playedTogether?: number;
}

export interface MatchCompletion {
  maxPlayers: number;
  players: number;
  spotsLeft: number;
  pendingInvitations: number;
  pendingRequests: number;
  canInviteMore: boolean;
}

export interface SuggestedPlayersResult {
  players: SuggestedPlayer[];
  weights: { location: number; skill: number; availability: number; reliability: number };
  spotsLeft?: number;
  completion?: MatchCompletion;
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
  /** Teams that my teams blocked. */
  blocked?: { teamId: string; rival: { id: string; name: string } }[];
}

/** A player met on the other side of saved pickup-match teams (GET /rivals/players). */
export interface PlayerRival {
  player: { id: string; name: string };
  sport: string;
  played: number;
  lastPlayed: string;
  tier: RivalTier;
  active: boolean;
  /** Both reviewed each other after playing. */
  mutual: boolean;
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
  /** Players of the two teams reviewed each other (added with player rivals; older servers leave it out). */
  mutual?: boolean;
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
/** What a support ticket is about (the backend decides safety/security from the words too). */
export type HandoffCategory = 'booking' | 'payment' | 'account' | 'owner' | 'player' | 'technical' | 'safety' | 'other';
export type TicketPriority = 'low' | 'medium' | 'high' | 'critical';
export type AssistantLanguage = 'en' | 'ur' | 'ur-roman';

export interface AssistantAction {
  label: string;
  path?: string;
  say?: string;
  /** Opens the support form (escalate: straight to a person). */
  handoff?: { category: HandoffCategory; priority: TicketPriority; details?: string; escalate?: boolean };
}

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  actions?: AssistantAction[];
  route?: 'script' | 'llm' | 'clarify' | 'fallback' | 'handoff';
  helpful?: boolean;
  createdAt: string;
  /** Kept by the browser from the reply's language, so an Urdu answer is laid out right to left. Not sent by the API. */
  language?: AssistantLanguage;
}

/** What a live answer was looked up from (sent with answers about venues, prices and slots). */
export interface AssistantRetrieval {
  asOf: string;
  lookups: string[];
}

/** How the backend understood a message (shown nowhere by default; useful for tests and debugging). */
export interface AssistantClassification {
  intent: string | null;
  confidence: number;
  source: string;
  entities: Record<string, unknown>;
  requiresAuth: boolean;
  requiresLiveData: boolean;
}

/**
 * The topic the assistant is on, so a visitor's follow-up ("and for cricket?", "the second one", "is it free tomorrow?")
 * is understood. The browser sends it back exactly as received; the backend re-checks every field and looks venues up
 * again, so these are references only, never facts to show.
 */
export interface AssistantTopic {
  intent?: string;
  sport?: string;
  /** The venue being talked about. */
  groundId?: string;
  /** The city or area the conversation is about. */
  place?: string;
  /** What was last asked about (price, slots, …). */
  ask?: string;
  /** The venues of the last list shown, in order ("the second one"). */
  groundIds?: string[];
  /** The date range last asked about (YYYY-MM-DD). */
  /** The days a "which day?" question offered (YYYY-MM-DD), for "what about the other day?". */
  days?: string[];
  from?: string;
  to?: string;
}

export interface AssistantReply {
  conversationId: string;
  messages: AssistantMessage[];
  intent: string | null;
  route: AssistantMessage['route'];
  language?: AssistantLanguage;
  classification?: AssistantClassification;
  retrieval?: AssistantRetrieval;
}

/** A visitor's reply: nothing is stored on the server, so the browser keeps the history, language and topic. */
export interface GuestReply {
  messages: AssistantMessage[];
  language: AssistantLanguage;
  topic: AssistantTopic | null;
  route: AssistantMessage['route'];
  intent: string | null;
  classification?: AssistantClassification;
  retrieval?: AssistantRetrieval;
}

/** A ticket as the backend confirms it after storing it. */
export interface TicketResult {
  id: string;
  category: HandoffCategory;
  priority: TicketPriority;
  escalated: boolean;
  /** An existing open ticket was escalated instead of a new one created. */
  updated: boolean;
  reason: string;
}

export type TicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  category: string;
  status: TicketStatus;
  priority: TicketPriority;
  /** Waiting for a person on the support team. */
  escalated?: boolean;
  escalatedAt?: string;
  bookingId?: string;
  resolutionNote?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  /** Admins only. */
  user?: { id: string; name: string; email: string };
  assignedTo?: string;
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
  /** The chat model providers (configured: has a key; resting: paused for a while after an error). */
  llmProviders?: { provider: string; fallback: string; providers: { name: string; model: string; configured: boolean; resting: boolean }[] };
  events: { kind: string; action: string; n: number }[];
  notifications: { kind: string; n: number }[];
  assistant: { questions: number; scripted: number; llm: number; unsure: number; helpful: number; unhelpful: number; handoffs: number; to_label: number };
  /** Anonymised, last 60 days (proposal: user behaviour analysis). */
  behaviour: {
    bookings?: number;
    busiest_hour: number | null;
    busiest_day: number | null;
    weekend_share?: number | null;
    avg_lead_hours: number | null;
    prepaid_share: number | null;
    repeat_share: number | null;
    /** Sessions marked Absent over sessions with attendance recorded. */
    noshow_rate: number | null;
    cancel_rate?: number | null;
    late_cancel_share?: number | null;
    top_sports?: { sport: string; share: number }[];
  };
}

export interface QuestionToLabel {
  id: string;
  text: string;
  guess: string | null;
  confidence: number | null;
  route: string | null;
  createdAt: string;
}
