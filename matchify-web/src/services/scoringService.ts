import { api, ApiRequestError, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { nameFor } from './people';
import type { AuthUser } from '@/types';

/**
 * Scorers: the player who booked asks someone on Matchify to keep the score of the game; the scorer accepts or
 * declines, then records the result once the game has started. The venue can record or correct it too.
 * Live with VITE_LIVE_MODULES "bookings" (API: /bookings/:id/scorer, /bookings/:id/score, /scoring; migration 026).
 */

export interface ScoreResult {
  teamA: string;
  teamB: string;
  scoreA: number;
  scoreB: number;
  notes: string;
  recordedBy: string;
  recordedAt: string;
}

export interface Scorecard {
  scorer: { id: string; name: string } | null;
  scorerStatus: 'requested' | 'accepted' | 'declined' | null;
  result: ScoreResult | null;
}

export interface ScoringItem {
  bookingId: string;
  reference: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  date: string;
  startTime: string;
  endTime: string;
  bookedBy: string;
  started: boolean;
  confirmed: boolean;
  scorecard: Scorecard;
}

export interface ScoreInput {
  teamA: string;
  teamB: string;
  scoreA: number;
  scoreB: number;
  notes?: string;
}

const mock = () => !isLive('bookings');
const EMPTY: Scorecard = { scorer: null, scorerStatus: null, result: null };

// Demo store: booking id -> scorecard.
const cards = new Map<string, Scorecard>();

async function demoBooking(id: string) {
  const b = await bookingService.getById(id).catch(() => null);
  if (!b) throw new ApiRequestError('Booking not found.', 404);
  return b;
}
const startedAt = (date: string, start: string) => new Date(`${date}T${start.slice(0, 5)}:00`).getTime() <= Date.now();

/** Client-side checks matching the API's, so a form can say what's wrong before sending. */
export function scoreProblems(input: ScoreInput): Partial<Record<keyof ScoreInput, string>> {
  const out: Partial<Record<keyof ScoreInput, string>> = {};
  if (!input.teamA.trim()) out.teamA = 'Name the first side.';
  else if (input.teamA.trim().length > 60) out.teamA = 'At most 60 characters.';
  if (!input.teamB.trim()) out.teamB = 'Name the second side.';
  else if (input.teamB.trim().length > 60) out.teamB = 'At most 60 characters.';
  else if (input.teamA.trim().toLowerCase() === input.teamB.trim().toLowerCase()) out.teamB = 'Give the two sides different names.';
  for (const k of ['scoreA', 'scoreB'] as const) {
    const v = input[k];
    if (!Number.isInteger(v) || v < 0) out[k] = 'Enter a whole number, 0 or more.';
    else if (v > 9999) out[k] = 'That score is too high.';
  }
  if ((input.notes ?? '').length > 500) out.notes = 'At most 500 characters.';
  return out;
}

export const scoringService = {
  async get(bookingId: string): Promise<Scorecard> {
    if (mock()) return mockDelay({ ...(cards.get(bookingId) ?? EMPTY) }, 150);
    return api.get<Scorecard>(`/bookings/${encodeURIComponent(bookingId)}/scorecard`);
  },

  async ask(viewer: AuthUser, bookingId: string, scorerId: string): Promise<Scorecard> {
    if (mock()) {
      if (scorerId === viewer.id) throw new ApiRequestError('Ask someone else to keep the score: you’re playing.', 422);
      const b = await demoBooking(bookingId);
      if (b.player_id !== viewer.id) throw new ApiRequestError('Booking not found.', 404);
      if (b.status !== 'pending' && b.status !== 'confirmed') throw new ApiRequestError('Only an upcoming or confirmed booking can have a scorer.', 409);
      if (cards.get(bookingId)?.result) throw new ApiRequestError('The score is already recorded.', 409);
      const card: Scorecard = { scorer: { id: scorerId, name: nameFor(scorerId) }, scorerStatus: 'requested', result: null };
      cards.set(bookingId, card);
      return mockDelay({ ...card }, 250);
    }
    return api.put<Scorecard>(`/bookings/${encodeURIComponent(bookingId)}/scorer`, { scorerId });
  },

  async withdraw(viewer: AuthUser, bookingId: string): Promise<Scorecard> {
    if (mock()) {
      const b = await demoBooking(bookingId);
      if (b.player_id !== viewer.id) throw new ApiRequestError('Booking not found.', 404);
      if (cards.get(bookingId)?.result) throw new ApiRequestError('The score is already recorded.', 409);
      cards.delete(bookingId);
      return mockDelay({ ...EMPTY }, 200);
    }
    return api.delete<Scorecard>(`/bookings/${encodeURIComponent(bookingId)}/scorer`);
  },

  async answer(viewer: AuthUser, bookingId: string, accept: boolean): Promise<Scorecard> {
    if (mock()) {
      const card = cards.get(bookingId);
      if (!card || card.scorer?.id !== viewer.id) throw new ApiRequestError('Scoring request not found.', 404);
      const next: Scorecard = { ...card, scorerStatus: accept ? 'accepted' : 'declined' };
      cards.set(bookingId, next);
      return mockDelay({ ...next }, 200);
    }
    return api.post<Scorecard>(`/bookings/${encodeURIComponent(bookingId)}/scorer/answer`, { accept });
  },

  async record(viewer: AuthUser, bookingId: string, input: ScoreInput): Promise<Scorecard> {
    const problems = scoreProblems(input);
    const first = Object.values(problems)[0];
    if (first) throw new ApiRequestError(first, 422);
    if (mock()) {
      const b = await demoBooking(bookingId);
      const card = cards.get(bookingId) ?? { ...EMPTY };
      const isScorer = card.scorer?.id === viewer.id && card.scorerStatus === 'accepted';
      const isVenue = viewer.role === 'ground_owner' || viewer.role === 'facility_staff';
      if (!isScorer && !isVenue) throw new ApiRequestError(card.scorer?.id === viewer.id ? 'Accept the request first, then record the score.' : 'Booking not found.', card.scorer?.id === viewer.id ? 403 : 404);
      if (b.status !== 'confirmed' && b.status !== 'completed') throw new ApiRequestError('Only a confirmed game can have a score.', 409);
      if (!startedAt(b.booking_date, b.start_time)) throw new ApiRequestError('The score can be recorded once the game has started.', 409);
      const next: Scorecard = {
        ...card,
        result: { teamA: input.teamA.trim(), teamB: input.teamB.trim(), scoreA: input.scoreA, scoreB: input.scoreB, notes: (input.notes ?? '').trim(), recordedBy: viewer.full_name, recordedAt: new Date().toISOString() },
      };
      cards.set(bookingId, next);
      return mockDelay({ ...next }, 250);
    }
    return api.put<Scorecard>(`/bookings/${encodeURIComponent(bookingId)}/score`, { ...input, notes: input.notes ?? '' });
  },

  /** Games the viewer has been asked to score. */
  async mine(viewer: AuthUser): Promise<ScoringItem[]> {
    if (mock()) {
      const items: ScoringItem[] = [];
      for (const [bookingId, card] of cards) {
        if (card.scorer?.id !== viewer.id || card.scorerStatus === 'declined') continue;
        const b = await bookingService.getById(bookingId).catch(() => null);
        if (!b) continue;
        items.push({
          bookingId,
          reference: b.reference,
          facilityName: b.facilityName,
          courtName: b.courtName,
          sportName: b.sportName,
          date: b.booking_date,
          startTime: b.start_time.slice(0, 5),
          endTime: b.end_time.slice(0, 5),
          bookedBy: b.player_name,
          started: startedAt(b.booking_date, b.start_time),
          confirmed: b.status === 'confirmed' || b.status === 'completed',
          scorecard: { ...card },
        });
      }
      return mockDelay(items, 200);
    }
    return api.get<ScoringItem[]>('/scoring');
  },

  /** Test-only: forget the demo scorecards. */
  resetDemo() {
    cards.clear();
  },
};
