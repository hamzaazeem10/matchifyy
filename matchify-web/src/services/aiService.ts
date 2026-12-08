import { api, ApiRequestError, isLive, mockDelay } from './api';
import { discoveryService } from './discoveryService';
import type {
  AiStatus,
  AssistantMessage,
  AssistantReply,

  ChallengeAction,
  DemandForecast,
  FacilityRecommendation,
  GeoPoint,
  HandoffCategory,
  InjuryRisk,
  MatchDetail,
  NoShowScore,
  QuestionToLabel,
  RivalryLeaderboardRow,
  RivalsView,
  SlotSuggestion,
  SlotSuggestionsResult,
  SuggestedPlayersResult,
  SupportTicket,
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
  [/cancel|refund/i, 'Open My bookings, choose the booking and press Cancel. Wallet payments come back to your wallet straight away.', [{ label: 'My bookings', path: '/my-bookings' }]],
  [/book|court|slot/i, 'Open Discover, pick a facility, choose a free time and pay by wallet, bank transfer or at the venue.', [{ label: 'Open Discover', path: '/discover' }]],
  [/wallet|balance|top ?up/i, 'Your wallet is on the Wallet page: top up there and pay for bookings in one tap.', [{ label: 'Wallet', path: '/wallet' }]],
  [/match|players?/i, 'Find open matches on the Matches page, or turn your own booking into a match.', [{ label: 'Matches', path: '/matches' }]],
  [/^(hi|hello|salam|hey)/i, 'Hi! I can help with bookings, payments, finding players, teams and your reliability score.', [{ label: 'Book a court', say: 'how do I book a court' }, { label: 'Find a match', say: 'find a match' }]],
];

function demoAnswer(text: string): AssistantMessage {
  const hit = DEMO_ANSWERS.find(([re]) => re.test(text.trim()));
  return {
    id: String(demoMessageId++),
    sender: 'assistant',
    text: hit ? hit[1] : 'I can only help with Matchify: bookings, payments, players, teams, tournaments and facilities. Could you rephrase that?',
    actions: hit ? hit[2] : [{ label: 'Talk to support', handoff: { category: 'general', priority: 'low' } }],
    route: hit ? 'script' : 'fallback',
    createdAt: new Date().toISOString(),
  };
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

  async setRivalOptIn(optIn: boolean): Promise<{ optedIn: boolean }> {
    if (!live()) return mockDelay({ optedIn: optIn }, 150);
    return api.put<{ optedIn: boolean }>('/rivals/opt-in', { optIn });
  },

  async challenge(teamId: string, rivalTeamId: string, slotIds: string[], message?: string): Promise<{ id: string }> {
    return api.post<{ id: string }>('/rivals/challenges', { teamId, rivalTeamId, slotIds, message });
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
    return api.post<AssistantReply>('/assistant/messages', { message, conversationId: conversationId ?? undefined });
  },

  async feedback(messageId: string, helpful: boolean): Promise<void> {
    if (!live()) return;
    await api.patch(`/assistant/messages/${messageId}/feedback`, { helpful });
  },

  async handoff(conversationId: string, category: HandoffCategory, details?: string): Promise<{ id: string; priority: string; category: string }> {
    if (!live()) {
      const t: SupportTicket = {
        id: String(demoTickets.length + 1),
        subject: (details || 'Help needed').slice(0, 120),
        description: details || 'Raised from the chat assistant.',
        category,
        status: 'open',
        priority: category === 'payment' || category === 'complaint' || category === 'safety' ? 'high' : 'medium',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      demoTickets = [t, ...demoTickets];
      return mockDelay({ id: t.id, priority: t.priority, category }, 200);
    }
    return api.post('/assistant/handoff', { conversationId, category, details: details || undefined });
  },

  // ---------------------------------------------------------------- support tickets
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
          behaviour: { busiest_hour: null, busiest_day: null, avg_lead_hours: null, prepaid_share: null, repeat_share: null, noshow_rate: null },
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
