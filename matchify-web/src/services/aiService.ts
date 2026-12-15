import { api, ApiRequestError, isLive, mockDelay } from './api';
import { discoveryService } from './discoveryService';
import { demoAreas, demoRecommendations } from './recommendDemo';
import { getAssistantLanguage } from './assistantPrefs';
import type {
  AiStatus,
  AssistantLanguage,
  AssistantMessage,
  AssistantReply,
  AssistantTopic,
  ChallengeAction,
  GuestReply,
  DemandForecast,
  DemandInsights,
  RevenueForecast,
  TeamBalance,
  SavedTeams,
  FacilityRecommendation,
  RecommendationArea,
  RecommendationQuery,
  RecommendationResult,
  GeoPoint,
  HandoffCategory,
  InjuryRisk,
  MatchDetail,
  NoShowScore,
  QuestionToLabel,
  PlayerRival,
  RivalryLeaderboardRow,
  RivalsView,
  SlotSuggestion,
  SlotSuggestionsResult,
  SuggestedPlayersResult,
  SupportTicket,
  TicketPriority,
  TicketResult,
  TicketStatus,
} from '@/types';

/*
 * The AI features (live when VITE_LIVE_MODULES includes "ai"). The browser only ever talks to the Matchify backend,
 * which calls the AI service with its own key and answers with rule-based results when the AI service is down, so
 * nothing here needs to know whether a model or a fallback answered (except `source`, which the screens show).
 *
 * Without the backend (demo mode) the answers are small, plausible samples built from the demo data.
 */

const live = () => isLive('ai');
/** Demo mode only: bookings confirmed with "I'm coming" in this visit. */
const demoConfirmed = new Set<string>();
const originParams = (origin?: GeoPoint | null) => (origin ? { lat: origin.lat, lng: origin.lng } : {});

// ---------------------------------------------------------------- demo-mode helpers
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function demoHeatmap(seed: string) {
  const out: DemandForecast['heatmap'] = [];
  for (let dow = 1; dow <= 7; dow++)
    for (let hour = 7; hour <= 22; hour++) {
      const evening = hour >= 17 && hour <= 21 ? 0.45 : hour >= 7 && hour <= 9 ? 0.15 : 0.08;
      const weekend = dow >= 6 ? 0.15 : 0;
      const jitter = ((hash(`${seed}${dow}${hour}`) % 100) / 100) * 0.12;
      out.push({ dow, hour, score: Math.round(Math.min(0.95, evening + weekend + jitter) * 1000) / 1000 });
    }
  return out;
}

let demoTickets: SupportTicket[] = [];
let demoConversation: { id: string; messages: AssistantMessage[] } | null = null;
let demoMessageId = 1;

const DEMO_ANSWERS: [RegExp, string, AssistantMessage['actions']][] = [
  [/cancel|refund/i, 'Open My bookings, choose the booking and press Cancel. If you already paid, the venue owner returns the money to you directly.', [{ label: 'My bookings', path: '/my-bookings' }]],
  [/book|court|slot/i, 'Open Discover, pick a facility and choose a free time. Then pay the venue from your bank app and send the payment details; the owner confirms once they approve it.', [{ label: 'Open Discover', path: '/discover' }]],
  [/wallet|balance|top ?up|pay|payment/i, 'Matchify has no wallet or online payments. After you book, you see the venue’s bank details: pay from your bank app, then send the amount, reference and receipt. The owner approves it and your booking is confirmed.', [{ label: 'My bookings', path: '/my-bookings' }]],
  [/match|players?/i, 'Find open matches on the Matches page, or turn your own booking into a match.', [{ label: 'Matches', path: '/matches' }]],
  [/^(hi|hello|salam|hey)/i, 'Hi! I can help with bookings, payments, finding players, teams and your reliability score.', [{ label: 'Book a court', say: 'how do I book a court' }, { label: 'Find a match', say: 'find a match' }]],
];

function demoAnswer(text: string): AssistantMessage {
  const hit = DEMO_ANSWERS.find(([re]) => re.test(text.trim()));
  return {
    id: String(demoMessageId++),
    sender: 'assistant',
    text: hit ? hit[1] : 'I can only help with Matchify: bookings, payments, players, teams, tournaments and facilities. Could you rephrase that?',
    actions: hit ? hit[2] : [{ label: 'Talk to support', handoff: { category: 'other', priority: 'low' } }],
    route: hit ? 'script' : 'fallback',
    createdAt: new Date().toISOString(),
  };
}

const DEMO_PRIORITY: Record<HandoffCategory, TicketPriority> = {
  safety: 'critical', payment: 'high', booking: 'medium', owner: 'medium', player: 'medium', account: 'medium', technical: 'medium', other: 'low',
};

function demoTicket(category: HandoffCategory, subject: string, description: string, escalate = false): TicketResult {
  const now = new Date().toISOString();
  const priority = DEMO_PRIORITY[category];
  const escalated = escalate || category === 'safety';
  const t: SupportTicket = { id: String(demoTickets.length + 1), subject: subject.slice(0, 120), description, category, status: 'open', priority, escalated, createdAt: now, updatedAt: now };
  demoTickets = [t, ...demoTickets];
  demoConversation?.messages.push({
    id: String(demoMessageId++),
    sender: 'assistant',
    text: escalated
      ? `Ticket #${t.id} is waiting for a person on our support team (${priority} priority). They’ll reply in your notifications and on the Support page.`
      : `Ticket #${t.id} is with our support team (${priority} priority). We’ll reply in your notifications.`,
    route: 'handoff',
    createdAt: now,
  });
  return { id: t.id, category, priority, escalated, updated: false, reason: 'demo' };
}

export const aiService = {
  isLive: live,

  // ---------------------------------------------------------------- players
  async recommendations(origin?: GeoPoint | null): Promise<FacilityRecommendation[]> {
    if (!live()) {
      const top = await discoveryService.search({ sort: 'rating', pageSize: 3 });
      return top.data.map((facility, i) => ({ facility, score: 0.8 - i * 0.1, reasons: ['Highly rated', ...(i === 0 ? ['Popular on Matchify'] : [])] }));
    }
    return api.get<FacilityRecommendation[]>('/ai/recommendations', { params: originParams(origin) });
  },

  /** Registered venues ranked for this player, with filters and a reason for each; plus map places nearby (not bookable). */
  async recommendVenues(q: RecommendationQuery): Promise<RecommendationResult> {
    if (!live()) return mockDelay(await demoRecommendations(q), 250);
    return api.get<RecommendationResult>('/ai/recommendations/venues', {
      params: {
        sport: q.sport,
        city: q.city,
        area: q.lat === undefined ? q.area : undefined,
        lat: q.lat,
        lng: q.lng,
        radius_km: q.radiusKm,
        max_price: q.maxPrice,
        min_rating: q.minRating,
        amenities: q.amenities?.length ? q.amenities.join(',') : undefined,
        indoor: q.indoor,
        time: q.time,
        include_full: q.includeFull ? 'true' : undefined,
        page: q.page,
        page_size: q.pageSize,
      },
    });
  },

  /** Areas to pick as "where I am" (OpenStreetMap localities; featured ones without a search). */
  async recommendationAreas(search?: string, city?: 'Islamabad' | 'Rawalpindi'): Promise<RecommendationArea[]> {
    if (!live()) {
      const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      return mockDelay(demoAreas().filter((a) => (!city || a.city === city) && words.every((w) => a.name.toLowerCase().includes(w))), 100);
    }
    return api.get<RecommendationArea[]>('/ai/recommendations/areas', { params: { q: search?.trim() || undefined, city } });
  },

  async slotSuggestions(origin?: GeoPoint | null): Promise<SlotSuggestionsResult> {
    if (!live()) {
      const top = await discoveryService.search({ sort: 'rating', pageSize: 3, hasOpenSlots: true });
      const suggestions: SlotSuggestion[] = top.data
        .filter((f) => f.nextSlot)
        .slice(0, 2)
        .map((f) => ({
          slotId: `${f.id}-${f.nextSlot!.date}-${f.nextSlot!.startTime}`,
          facilityId: f.id,
          facilityName: f.name,
          area: f.area,
          courtId: '',
          courtName: f.nextSlot!.courtName,
          sport: f.sports[0] ?? { id: 'sport_futsal', name: 'Futsal' },
          date: f.nextSlot!.date,
          startTime: f.nextSlot!.startTime,
          endTime: f.nextSlot!.endTime,
          price: f.startingPricePerHour,
          reasons: ['A place you play at', 'Your usual price range'],
        }));
      return { suggestions, hasRoutine: suggestions.length > 0 };
    }
    return api.get<SlotSuggestionsResult>('/ai/slot-suggestions', { params: originParams(origin) });
  },

  async alternatives(slotId: string, origin?: GeoPoint | null): Promise<SlotSuggestion[]> {
    if (!live()) return mockDelay([], 200);
    return api.get<SlotSuggestion[]>('/ai/alternatives', { params: { slot_id: slotId, ...originParams(origin) } });
  },

  /** The player's own load this week, or as it would be after booking `slotId`. */
  async injuryRisk(slotId?: string): Promise<InjuryRisk> {
    if (!live()) {
      return mockDelay({ score: 12, level: 'Low' as const, signals: [], week: { sessions: 2, hours: 2, sports: ['Futsal'] }, advice: null }, 200);
    }
    return api.get<InjuryRisk>('/ai/injury-risk', { params: { slot_id: slotId } });
  },

  /** Records that a suggestion was opened or led to a booking (to measure whether suggestions help). Never throws. */
  track(kind: 'recommendation' | 'slot_suggestion' | 'alternative' | 'match_suggestion', action: 'opened' | 'booked'): void {
    if (!live()) return;
    api.post('/ai/events', { kind, action }).catch(() => undefined);
  },

  // ---------------------------------------------------------------- owners
  async noShow(bookingIds: string[]): Promise<NoShowScore[]> {
    if (!bookingIds.length) return [];
    if (!live()) {
      return mockDelay(
        bookingIds.map((id) => {
          const p = Math.round((0.08 + (hash(id) % 60) / 100) * 1000) / 1000;
          return { bookingId: id, probability: p, level: p >= 0.6 ? ('High' as const) : p >= 0.4 ? ('Medium' as const) : ('Low' as const), reasons: p >= 0.4 ? ['not paid in advance'] : [], source: 'estimate' as const };
        }),
        200,
      );
    }
    return api.get<NoShowScore[]>('/ai/no-show', { params: { booking_ids: bookingIds.join(',') } });
  },

  /** Which of the player's own bookings they've confirmed ("I'm coming"). */
  async attendanceConfirmations(bookingIds: string[]): Promise<string[]> {
    if (!bookingIds.length) return [];
    if (!live()) return mockDelay(bookingIds.filter((id) => demoConfirmed.has(id)), 100);
    return (await api.get<{ confirmed: string[] }>('/ai/attendance-confirmations', { params: { booking_ids: bookingIds.join(',') } })).confirmed;
  },

  /** "I'm coming" for the player's own upcoming booking. Repeating it changes nothing. */
  async confirmAttendance(bookingId: string): Promise<void> {
    if (!live()) {
      demoConfirmed.add(bookingId);
      return mockDelay(undefined, 150);
    }
    await api.post(`/ai/bookings/${bookingId}/attendance-confirmation`, {});
  },

  /** The most even split of a match's current players (organizer only). */
  async teamSuggestion(matchId: string): Promise<{ players: number; balance: TeamBalance }> {
    if (!live()) throw new ApiRequestError('Team balancing needs the live backend.', 400);
    return api.get(`/matches/${matchId}/teams/suggestion`);
  },

  /** How even a hand-arranged split is; fails if the match's players changed meanwhile. */
  async evaluateTeams(matchId: string, teamA: string[], teamB: string[]): Promise<{ players: number; balance: TeamBalance }> {
    if (!live()) throw new ApiRequestError('Team balancing needs the live backend.', 400);
    return api.post(`/matches/${matchId}/teams/evaluate`, { teamA, teamB });
  },

  /** The organizer confirms the teams; every player is told theirs. */
  async saveTeams(matchId: string, teamA: string[], teamB: string[]): Promise<SavedTeams> {
    if (!live()) throw new ApiRequestError('Saving teams needs the live backend.', 400);
    return api.put(`/matches/${matchId}/teams`, { teamA, teamB });
  },

  /** Saved teams for anyone in the match. */
  async matchTeams(matchId: string): Promise<SavedTeams> {
    if (!live()) return mockDelay({ savedAt: null, teams: null, unassigned: [], outOfDate: false }, 100);
    return api.get(`/matches/${matchId}/teams`);
  },

  /** One venue's demand insights from its own past slots. Demo mode has no history, and says so. */
  async demandInsights(facilityId: string): Promise<DemandInsights> {
    if (!live()) {
      return mockDelay({
        facilityId,
        sufficiency: { level: 'none' as const, pastSlots: 0, daysOfHistory: 0, note: 'Demo mode has no booking history, so there are no insights to show.' },
        overallFillRate: null, busiest: [], underused: [], bySport: [],
        backtest: { status: 'insufficient_data' as const, method: 'same weekday and hour in the 6 weeks before', testDays: 14, testSlots: 0, reason: 'no history in demo mode' },
        limitations: [],
      }, 150);
    }
    return api.get<DemandInsights>('/ai/demand/insights', { params: { ground_id: facilityId } });
  },

  /** Expected booking value for the coming days at one venue. Demo mode has no slots or bookings, and says so. */
  async revenueForecast(facilityId: string, days = 7): Promise<RevenueForecast> {
    if (!live()) {
      return mockDelay({
        facilityId, source: 'history' as const, days: [], total: { confirmed: 0, expected: 0, low: 0, high: 0 }, typicalPerDay: null,
        backtest: { status: 'insufficient_data' as const, method: 'same weekday and hour in the 6 weeks before', testDays: 0, reason: 'no history in demo mode' },
        limitations: [],
      }, 150);
    }
    return api.get<RevenueForecast>('/ai/revenue/forecast', { params: { ground_id: facilityId, days } });
  },

  async demand(facilityId?: string, days = 7): Promise<DemandForecast[]> {
    if (!live()) {
      const today = new Date();
      const daily = Array.from({ length: days }, (_, i) => {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return { date, expectedBookings: 6 + (hash(date) % 5), booked: i === 0 ? 4 : 0, slots: 14 };
      });
      const id = facilityId ?? 'demo';
      return mockDelay([{ facilityId: id, source: 'history' as const, daily, heatmap: demoHeatmap(id), typicalPerDay: 7, surgeTomorrow: false, expectedTomorrow: daily[1]?.expectedBookings ?? 0 }], 300);
    }
    return api.get<DemandForecast[]>('/ai/demand', { params: { ground_id: facilityId, days } });
  },

  // ---------------------------------------------------------------- matches
  async suggestedPlayers(matchId: string): Promise<SuggestedPlayersResult> {
    if (!live()) return mockDelay({ players: [], weights: { location: 0.25, skill: 0.3, availability: 0.25, reliability: 0.2 } }, 200);
    return api.get<SuggestedPlayersResult>(`/matches/${matchId}/suggested-players`);
  },

  async invite(matchId: string, userId: string): Promise<MatchDetail> {
    if (!live()) throw new ApiRequestError('Invitations need the live backend.', 400);
    return api.post<MatchDetail>(`/matches/${matchId}/invitations`, { userId });
  },

  async myInvitations(): Promise<{ id: string; invitedBy: string; createdAt: string; match: MatchDetail }[]> {
    if (!live()) return mockDelay([], 150);
    return api.get('/matches/invitations/mine');
  },

  async answerInvitation(invitationId: string, status: 'accepted' | 'declined'): Promise<MatchDetail> {
    return api.patch<MatchDetail>(`/matches/invitations/${invitationId}`, { status });
  },

  async withdrawInvitation(invitationId: string): Promise<MatchDetail> {
    return api.delete<MatchDetail>(`/matches/invitations/${invitationId}`);
  },

  // ---------------------------------------------------------------- rivals
  async rivals(): Promise<RivalsView> {
    if (!live()) return mockDelay({ optedIn: true, teams: [], rivals: [], challenges: [] }, 200);
    return api.get<RivalsView>('/rivals');
  },

  async rivalsLeaderboard(facilityId?: string): Promise<RivalryLeaderboardRow[]> {
    if (!live()) return mockDelay([], 150);
    return api.get<RivalryLeaderboardRow[]>('/rivals/leaderboard', { params: { facility_id: facilityId } });
  },

  async playerRivals(): Promise<PlayerRival[]> {
    if (!live()) return mockDelay([], 150);
    return api.get<PlayerRival[]>('/rivals/players');
  },

  async setRivalOptIn(optIn: boolean): Promise<{ optedIn: boolean }> {
    if (!live()) return mockDelay({ optedIn: optIn }, 150);
    return api.put<{ optedIn: boolean }>('/rivals/opt-in', { optIn });
  },

  async challenge(teamId: string, rivalTeamId: string, slotIds: string[], message?: string): Promise<{ id: string }> {
    return api.post<{ id: string }>('/rivals/challenges', { teamId, rivalTeamId, slotIds, message });
  },

  async blockRival(teamId: string, rivalTeamId: string): Promise<void> {
    await api.post('/rivals/blocks', { teamId, rivalTeamId });
  },

  async unblockRival(teamId: string, rivalTeamId: string): Promise<void> {
    await api.delete(`/rivals/blocks/${teamId}/${rivalTeamId}`);
  },

  async actOnChallenge(id: string, action: ChallengeAction): Promise<void> {
    await api.patch(`/rivals/challenges/${id}`, action);
  },

  // ---------------------------------------------------------------- assistant
  async conversation(): Promise<{ conversationId: string | null; messages: AssistantMessage[] }> {
    if (!live()) return mockDelay({ conversationId: demoConversation?.id ?? null, messages: demoConversation?.messages ?? [] }, 100);
    return api.get('/assistant/conversation');
  },

  async ask(message: string, conversationId?: string | null): Promise<AssistantReply> {
    if (!live()) {
      demoConversation ??= { id: 'demo', messages: [] };
      const q: AssistantMessage = { id: String(demoMessageId++), sender: 'user', text: message, createdAt: new Date().toISOString() };
      const a = demoAnswer(message);
      demoConversation.messages.push(q, a);
      return mockDelay({ conversationId: 'demo', messages: [q, a], intent: null, route: a.route }, 300);
    }
    const preferred = getAssistantLanguage();
    return api.post<AssistantReply>('/assistant/messages', { message, conversationId: conversationId ?? undefined, ...(preferred !== 'auto' ? { preferredLanguage: preferred } : {}) });
  },

  /** A visitor's question (no account): general answers only, nothing stored on the server. */
  async askAsGuest(message: string, history: { role: 'user' | 'assistant'; content: string }[], language?: AssistantLanguage | null, topic?: AssistantTopic | null): Promise<GuestReply> {
    if (!live()) {
      const q: AssistantMessage = { id: `g-${demoMessageId++}`, sender: 'user', text: message, createdAt: new Date().toISOString() };
      const a = { ...demoAnswer(message), id: `g-${demoMessageId++}` };
      return mockDelay({ messages: [q, a], language: language ?? 'en', topic: null, route: a.route, intent: null }, 300);
    }
    const preferred = getAssistantLanguage();
    return api.post<GuestReply>('/assistant/guest/messages', {
      message,
      history: history.slice(-6),
      language: language ?? undefined,
      topic: topic ?? undefined,
      ...(preferred !== 'auto' ? { preferredLanguage: preferred } : {}),
    });
  },

  /** Clears the signed-in user's conversation: it's no longer shown or used for answers. */
  async clearConversation(): Promise<void> {
    if (!live()) {
      demoConversation = null;
      return mockDelay(undefined, 100);
    }
    await api.delete('/assistant/conversation');
  },

  async feedback(messageId: string, helpful: boolean): Promise<void> {
    if (!live()) return;
    await api.patch(`/assistant/messages/${messageId}/feedback`, { helpful });
  },

  /** Raises a ticket from the chat; the conversation is attached and the backend sets the priority. */
  async handoff(conversationId: string, category: HandoffCategory, details?: string): Promise<TicketResult> {
    if (!live()) return mockDelay(demoTicket(category, details || 'Help needed', details || 'Raised from the chat assistant.'), 200);
    return api.post<TicketResult>('/assistant/handoff', { conversationId, category, details: details || undefined });
  },

  /** "Talk to a person": escalates this conversation's open ticket, or opens one waiting for a person. */
  async escalate(conversationId: string, category?: HandoffCategory, details?: string): Promise<TicketResult> {
    if (!live()) return mockDelay(demoTicket(category ?? 'other', details || 'Wants to talk to a person', details || 'Raised from the chat assistant.', true), 200);
    return api.post<TicketResult>('/assistant/escalate', { conversationId, category, details: details || undefined });
  },

  // ---------------------------------------------------------------- support tickets
  /** A ticket from the Support page (outside the chat). */
  async createTicket(input: { category: HandoffCategory; subject: string; description: string; bookingId?: string }): Promise<TicketResult> {
    if (!live()) {
      if (input.subject.trim().length < 5) throw new ApiRequestError('Give the problem a short title (at least 5 characters).', 400);
      if (input.description.trim().length < 10) throw new ApiRequestError('Describe what happened (at least 10 characters).', 400);
      return mockDelay(demoTicket(input.category, input.subject.trim(), input.description.trim()), 200);
    }
    return api.post<TicketResult>('/support/tickets', input);
  },

  async tickets(status?: TicketStatus | 'all'): Promise<SupportTicket[]> {
    if (!live()) return mockDelay(demoTickets.filter((t) => !status || status === 'all' || t.status === status), 150);
    return api.get<SupportTicket[]>('/support/tickets', { params: { status } });
  },

  async ticket(id: string): Promise<SupportTicket> {
    if (!live()) {
      const t = demoTickets.find((x) => x.id === id);
      if (!t) throw new ApiRequestError('That ticket no longer exists.', 404);
      return mockDelay({ ...t, transcript: demoConversation?.messages ?? [] }, 150);
    }
    return api.get<SupportTicket>(`/support/tickets/${id}`);
  },

  async updateTicket(id: string, status: TicketStatus, note?: string): Promise<SupportTicket> {
    if (!live()) {
      if (status === 'resolved' && (!note || note.trim().length < 5)) throw new ApiRequestError('Write a short reply for the user (at least 5 characters).', 400);
      demoTickets = demoTickets.map((t) => (t.id === id ? { ...t, status, resolutionNote: note || t.resolutionNote, updatedAt: new Date().toISOString() } : t));
      return mockDelay(demoTickets.find((t) => t.id === id)!, 150);
    }
    return api.patch<SupportTicket>(`/support/tickets/${id}`, { status, note: note || undefined });
  },

  // ---------------------------------------------------------------- admin
  async status(): Promise<AiStatus> {
    if (!live()) {
      return mockDelay(
        {
          service: { configured: false, reachable: false, available: false },
          models: null,
          retraining: null,
          data: null,
          realDataTarget: null,
          llm: false,
          events: [],
          notifications: [],
          assistant: { questions: 0, scripted: 0, llm: 0, unsure: 0, helpful: 0, unhelpful: 0, handoffs: 0, to_label: 0 },
          behaviour: { bookings: 0, busiest_hour: null, busiest_day: null, weekend_share: null, avg_lead_hours: null, prepaid_share: null, repeat_share: null, noshow_rate: null, cancel_rate: null, late_cancel_share: null, top_sports: [] },
        },
        200,
      );
    }
    return api.get<AiStatus>('/ai/status');
  },

  async retrain(models?: string[]): Promise<void> {
    if (!live()) throw new ApiRequestError('The AI service isn’t set up in demo mode.', 403);
    await api.post('/ai/retrain', { models });
  },

  async questionsToLabel(): Promise<{ intents: { id: string; label: string }[]; questions: QuestionToLabel[] }> {
    if (!live()) return mockDelay({ intents: [], questions: [] }, 150);
    return api.get('/admin/assistant/questions');
  },

  async labelQuestion(id: string, intent: string): Promise<void> {
    await api.patch(`/admin/assistant/questions/${id}`, { intent });
  },
};


/** Facility time like "18:00" as "6:00 PM". */
export const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
export const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
