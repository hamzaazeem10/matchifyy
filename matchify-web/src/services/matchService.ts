import { api, ApiRequestError, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { eventBus } from './eventBus';
import { groundService } from './groundService';
import { nameFor, notifyUser } from './people';
import { demoProfiles } from '@/data/demoProfiles';
import { createSeedMatches } from '@/data/matchesData';
import type { SeedMatches, StoredMatch } from '@/data/matchesData';
import { parseLocation } from '@/utils/location';
import { hasTimePassed } from '@/utils/slotTime';
import { SKILL_LEVELS } from '@/types';
import type {
  AuthUser,
  BookingWithDetails,
  CourtWithDetails,
  CreateMatchInput,
  EligibleBooking,
  FacilityWithDetails,
  MatchDetail,
  MatchListResult,
  MatchQuery,
  MatchRelation,
  MatchSummary,
  MyRequestView,
  PlayerAttendance,
  RecentMatchView,
} from '@/types';


/** Live when VITE_LIVE_MODULES includes 'community' (or 'all'). */
const communityMock = () => !isLive('community');
// ---------------------------------------------------------------------------
// MOCK. In production these are server rules over `matches`, `match_players` and `join_requests`. The ones that
// matter: only the booking's owner organises the match; a match never holds more than `max_players`; a player has at
// most one live request per match; and cancelling the booking cancels the match.
// ---------------------------------------------------------------------------

export const DEFAULT_MATCH_PAGE_SIZE = 9;

let store: SeedMatches | null = null;
function data(): SeedMatches {
  if (!store) store = createSeedMatches(bookingService.getSnapshot(), courtService.getSnapshot());
  return store;
}

interface Context {
  bookings: Record<string, BookingWithDetails>;
  courts: Record<string, CourtWithDetails>;
  facilities: Record<string, FacilityWithDetails>;
}

function context(): Context {
  return {
    bookings: Object.fromEntries(bookingService.getSnapshot().map((b) => [b.id, b])),
    courts: Object.fromEntries(courtService.getSnapshot().map((c) => [c.id, c])),
    facilities: Object.fromEntries(groundService.getSnapshot().map((f) => [f.id, f])),
  };
}

function summarize(m: StoredMatch, ctx: Context, viewerId: string): MatchSummary | null {
  const booking = ctx.bookings[m.booking_id];
  const court = booking && ctx.courts[booking.court_id];
  const facility = court && ctx.facilities[court.ground_id];
  if (!booking || !court || !facility) return null;

  const players = data().players.filter((p) => p.match_id === m.id);
  const requests = data().requests.filter((r) => r.match_id === m.id);
  const lifecycle = m.cancelledByOrganizer || booking.status === 'cancelled' ? 'cancelled' : hasTimePassed(booking.booking_date, booking.end_time) ? 'completed' : 'scheduled';
  const relation: MatchRelation =
    booking.player_id === viewerId ? 'organizer' : players.some((p) => p.player_id === viewerId) ? 'player' : requests.some((r) => r.player_id === viewerId && r.status === 'pending') ? 'requested' : 'none';
  const { area, region } = parseLocation(facility.city);

  return {
    id: m.id,
    title: m.title,
    sportId: m.sport_id,
    sportName: court.sport.name,
    facilityId: facility.id,
    facilityName: facility.name,
    area,
    region,
    courtName: court.name,
    date: booking.booking_date,
    startTime: booking.start_time,
    endTime: booking.end_time,
    organizerId: booking.player_id,
    organizerName: booking.player_name,
    skillLevel: m.skillLevel,
    maxPlayers: m.max_players,
    playersCount: players.length,
    spotsLeft: Math.max(0, m.max_players - players.length),
    lifecycle,
    relation,
    pendingRequestsCount: relation === 'organizer' ? requests.filter((r) => r.status === 'pending').length : 0,
  };
}

function detail(m: StoredMatch, ctx: Context, viewerId: string): MatchDetail {
  const summary = summarize(m, ctx, viewerId);
  if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
  const booking = ctx.bookings[m.booking_id];
  const requests = data().requests.filter((r) => r.match_id === m.id);

  return {
    ...summary,
    description: m.description,
    bookingId: booking.id,
    bookingReference: booking.reference,
    players: data()
      .players.filter((p) => p.match_id === m.id)
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at))
      .map((p) => {
        const mark = data().attendance.find((a) => a.match_id === m.id && a.player_id === p.player_id);
        return {
          playerId: p.player_id,
          name: nameFor(p.player_id),
          photoUrl: demoProfiles.photo(p.player_id),
          isOrganizer: p.player_id === booking.player_id,
          joinedAt: p.joined_at,
          attendance: (mark ? (mark.attended ? 'present' : 'absent') : 'not_marked') as PlayerAttendance,
        };
      }),
    requests:
      summary.relation === 'organizer'
        ? requests.map((r) => ({ id: r.id, playerId: r.player_id, playerName: nameFor(r.player_id), status: r.status, createdAt: r.created_at })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    myRequestId: requests.find((r) => r.player_id === viewerId && r.status === 'pending')?.id,
    canMarkAttendance: summary.relation === 'organizer' && summary.lifecycle === 'completed',
    statusNote:
      summary.lifecycle === 'cancelled'
        ? booking.status === 'cancelled'
          ? 'This match was cancelled because its court booking was cancelled.'
          : 'The organizer cancelled this match.'
        : summary.lifecycle === 'completed'
          ? 'This match has been played.'
          : undefined,
  };
}

function findMatch(id: string): StoredMatch {
  const match = data().matches.find((m) => m.id === id);
  if (!match) throw new ApiRequestError('Match not found. It may have been removed.', 404);
  return match;
}

function requireScheduled(summary: MatchSummary): void {
  if (summary.lifecycle === 'cancelled') throw new ApiRequestError('This match has been cancelled.', 409);
  if (summary.lifecycle === 'completed') throw new ApiRequestError('This match has already been played.', 409);
}

function matchesQuery(m: MatchSummary, q: MatchQuery): boolean {
  if (q.sportId && q.sportId !== 'all' && m.sportId !== q.sportId) return false;
  if (q.skillLevel && q.skillLevel !== 'all' && m.skillLevel !== q.skillLevel) return false;
  if (q.region && q.region !== 'all' && m.region !== q.region) return false;
  if (q.onlyWithSpots && m.spotsLeft === 0) return false;
  if (q.search?.trim()) {
    const needle = q.search.trim().toLowerCase();
    if (![m.title, m.facilityName, m.area, m.sportName, m.organizerName].join(' ').toLowerCase().includes(needle)) return false;
  }
  return true;
}

// A cancelled booking cancels its match (derived above), and everyone who was in it hears about it.
eventBus.on<BookingWithDetails>('booking.cancelled', (booking) => {
  if (!store) return; // no matches exist yet, so nothing to tell
  const match = data().matches.find((m) => m.booking_id === booking.id);
  if (!match) return;
  data()
    .players.filter((p) => p.match_id === match.id && p.player_id !== booking.player_id)
    .forEach((p) => notifyUser(p.player_id, 'match', 'Match cancelled', `${match.title} was cancelled because the court booking was cancelled.`, `/matches/${match.id}`));
});

export const matchService = {
  async list(query: MatchQuery, viewer: AuthUser): Promise<MatchListResult> {
    if (communityMock()) {
      const ctx = context();
      const all = data().matches.map((m) => summarize(m, ctx, viewer.id)).filter((m): m is MatchSummary => m !== null);
      const scope = query.scope ?? 'find';

      const scoped =
        scope === 'mine'
          ? all.filter((m) => m.relation === 'organizer' || m.relation === 'player')
          : all.filter((m) => m.lifecycle === 'scheduled' && (m.relation === 'none' || m.relation === 'requested'));

      const when = (m: MatchSummary) => `${m.date}${m.startTime}`;
      const sorted = scoped
        .filter((m) => matchesQuery(m, query))
        // Upcoming first (soonest), then finished/cancelled (most recent first).
        .sort((a, b) => (a.lifecycle === 'scheduled') === (b.lifecycle === 'scheduled') ? (a.lifecycle === 'scheduled' ? when(a).localeCompare(when(b)) : when(b).localeCompare(when(a))) : a.lifecycle === 'scheduled' ? -1 : 1);

      const pageSize = query.pageSize ?? DEFAULT_MATCH_PAGE_SIZE;
      const total = sorted.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
      return mockDelay({ data: sorted.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages }, 400);
    }
    return api.get<MatchListResult>('/matches', { params: { ...query } });
  },

  async getById(id: string, viewer: AuthUser): Promise<MatchDetail> {
    if (communityMock()) return mockDelay(detail(findMatch(id), context(), viewer.id), 350);
    return api.get<MatchDetail>(`/matches/${id}`);
  },

  /** The viewer's own join requests, newest first, each with its match. */
  async listMyRequests(viewer: AuthUser): Promise<MyRequestView[]> {
    if (communityMock()) {
      const ctx = context();
      const mine = data()
        .requests.filter((r) => r.player_id === viewer.id)
        .map((r) => {
          const m = data().matches.find((x) => x.id === r.match_id);
          const match = m && summarize(m, ctx, viewer.id);
          return match ? { id: r.id, status: r.status, createdAt: r.created_at, match } : null;
        })
        .filter((r): r is MyRequestView => r !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return mockDelay(mine, 350);
    }
    return api.get<MyRequestView[]>('/matches/requests/mine');
  },

  /** The viewer's upcoming bookings that don't have a match yet. */
  async listEligibleBookings(viewer: AuthUser): Promise<EligibleBooking[]> {
    if (communityMock()) {
      const taken = new Set(data().matches.filter((m) => !m.cancelledByOrganizer).map((m) => m.booking_id));
      const courts = Object.fromEntries(courtService.getSnapshot().map((c) => [c.id, c]));
      const eligible = bookingService
        .getSnapshot()
        .filter((b) => b.player_id === viewer.id && (b.status === 'pending' || b.status === 'confirmed') && !hasTimePassed(b.booking_date, b.start_time) && !taken.has(b.id))
        .sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`))
        .map((booking) => ({ booking, maxCapacity: Math.max(2, courts[booking.court_id]?.capacity ?? 10) }));
      return mockDelay(eligible, 350);
    }
    return api.get<EligibleBooking[]>('/matches/eligible-bookings');
  },

  /** Which of these bookings already have a live match (used to show "View match" instead of "Create match"). */
  async getMatchIdsForBookings(bookingIds: string[]): Promise<Record<string, string>> {
    if (communityMock()) {
      const map: Record<string, string> = {};
      data()
        .matches.filter((m) => bookingIds.includes(m.booking_id) && !m.cancelledByOrganizer)
        .forEach((m) => {
          map[m.booking_id] = m.id;
        });
      return mockDelay(map, 200);
    }
    return api.get<Record<string, string>>('/matches/by-booking', { params: { booking_ids: bookingIds.join(',') } });
  },

  async create(viewer: AuthUser, input: CreateMatchInput): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const booking = ctx.bookings[input.bookingId];
      if (!booking) throw new ApiRequestError('That booking no longer exists.', 404);
      if (booking.player_id !== viewer.id) throw new ApiRequestError('You can only create a match from your own booking.', 403);
      if (booking.status !== 'pending' && booking.status !== 'confirmed') throw new ApiRequestError(`A ${booking.status} booking can’t host a match.`, 422);
      if (hasTimePassed(booking.booking_date, booking.start_time)) throw new ApiRequestError('That session has already started.', 422);
      if (data().matches.some((m) => m.booking_id === booking.id && !m.cancelledByOrganizer)) throw new ApiRequestError('This booking already has a match.', 409);

      const title = input.title.trim();
      if (title.length < 3 || title.length > 60) throw new ApiRequestError('Give the match a title between 3 and 60 characters.', 422);
      if (!SKILL_LEVELS.includes(input.skillLevel)) throw new ApiRequestError('Choose a skill level.', 422);
      const capacity = Math.max(2, ctx.courts[booking.court_id]?.capacity ?? 10);
      if (!Number.isInteger(input.maxPlayers) || input.maxPlayers < 2 || input.maxPlayers > capacity) {
        throw new ApiRequestError(`Players must be between 2 and ${capacity}, the most this court holds.`, 422);
      }
      if (input.description.length > 300) throw new ApiRequestError('Keep the description under 300 characters.', 422);

      const now = new Date().toISOString();
      const match: StoredMatch = {
        id: `mch_new_${Math.random().toString(36).slice(2, 9)}`,
        booking_id: booking.id,
        sport_id: ctx.courts[booking.court_id].sport_id,
        title,
        max_players: input.maxPlayers,
        created_at: now,
        skillLevel: input.skillLevel,
        description: input.description.trim() || undefined,
      };
      data().matches.push(match);
      data().players.push({ id: `mp_${match.id}_0`, match_id: match.id, player_id: viewer.id, joined_at: now }); // the organizer plays too
      return mockDelay(detail(match, ctx, viewer.id), 500);
    }
    return api.post<MatchDetail>('/matches', input);
  },

  async requestToJoin(viewer: AuthUser, matchId: string): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const match = findMatch(matchId);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      requireScheduled(summary);
      if (summary.relation === 'organizer') throw new ApiRequestError('You’re organising this match.', 422);
      if (summary.relation === 'player') throw new ApiRequestError('You’re already in this match.', 409);

      const previous = data().requests.filter((r) => r.match_id === matchId && r.player_id === viewer.id);
      if (previous.some((r) => r.status === 'pending')) throw new ApiRequestError('You’ve already asked to join this match.', 409);
      if (previous.some((r) => r.status === 'rejected')) throw new ApiRequestError('The organizer declined your earlier request for this match.', 409);
      if (summary.spotsLeft === 0) throw new ApiRequestError('This match is full.', 409);

      data().requests.push({ id: `req_new_${Math.random().toString(36).slice(2, 9)}`, match_id: matchId, player_id: viewer.id, status: 'pending', created_at: new Date().toISOString() });
      notifyUser(summary.organizerId, 'join_request', 'New join request', `${viewer.full_name} wants to join ${match.title}.`, `/matches/${matchId}`);
      return mockDelay(detail(match, ctx, viewer.id), 400);
    }
    return api.post<MatchDetail>(`/matches/${matchId}/requests`, {});
  },

  /** Withdraws the player's own pending request. (The schema has no "cancelled" status, so it is simply removed.) */
  async withdrawRequest(viewer: AuthUser, requestId: string): Promise<{ success: true }> {
    if (communityMock()) {
      const request = data().requests.find((r) => r.id === requestId);
      if (!request) throw new ApiRequestError('That request no longer exists.', 404);
      if (request.player_id !== viewer.id) throw new ApiRequestError('You can only withdraw your own requests.', 403);
      if (request.status !== 'pending') throw new ApiRequestError(`This request was already ${request.status}.`, 409);
      store = { ...data(), requests: data().requests.filter((r) => r.id !== requestId) };
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/matches/requests/${requestId}`);
  },

  /** The organizer accepts or declines a request. Accepting adds the player, and never past `max_players`. */
  async respond(viewer: AuthUser, requestId: string, decision: 'accepted' | 'rejected'): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const request = data().requests.find((r) => r.id === requestId);
      if (!request) throw new ApiRequestError('That request no longer exists.', 404);
      const match = findMatch(request.match_id);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      if (summary.relation !== 'organizer') throw new ApiRequestError('Only the organizer can respond to join requests.', 403);
      if (request.status !== 'pending') throw new ApiRequestError(`This request was already ${request.status}.`, 409);
      requireScheduled(summary);

      if (decision === 'accepted') {
        if (summary.spotsLeft === 0) throw new ApiRequestError('The match is full. Reject this request, or free up a spot first.', 409);
        data().players.push({ id: `mp_${request.id}`, match_id: match.id, player_id: request.player_id, joined_at: new Date().toISOString() });
      }
      request.status = decision;
      notifyUser(
        request.player_id,
        'join_request',
        decision === 'accepted' ? 'Request accepted' : 'Request declined',
        decision === 'accepted' ? `${summary.organizerName} accepted your request to join ${match.title}.` : `${summary.organizerName} declined your request to join ${match.title}.`,
        `/matches/${match.id}`
      );
      return mockDelay(detail(match, ctx, viewer.id), 400);
    }
    return api.patch<MatchDetail>(`/matches/requests/${requestId}`, { status: decision });
  },

  async leave(viewer: AuthUser, matchId: string): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const match = findMatch(matchId);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      if (summary.relation === 'organizer') throw new ApiRequestError('Organizers can’t leave their own match. Cancel the match instead.', 422);
      if (summary.relation !== 'player') throw new ApiRequestError('You’re not in this match.', 409);
      requireScheduled(summary);

      store = { ...data(), players: data().players.filter((p) => !(p.match_id === matchId && p.player_id === viewer.id)) };
      notifyUser(summary.organizerId, 'match', 'A player left', `${viewer.full_name} left ${match.title}. There’s a spot open again.`, `/matches/${matchId}`);
      return mockDelay(detail(match, ctx, viewer.id), 400);
    }
    return api.delete<MatchDetail>(`/matches/${matchId}/players/me`);
  },

  // ---- Attendance: who actually turned up (separate from who booked) --------------------------------------------

  /** The organizer marks a player present or absent once the match has been played. `null` clears the mark. */
  async setAttendance(viewer: AuthUser, matchId: string, playerId: string, attended: boolean | null): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const match = findMatch(matchId);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      if (summary.relation !== 'organizer') throw new ApiRequestError('Only the organizer can mark attendance.', 403);
      if (summary.lifecycle === 'cancelled') throw new ApiRequestError('This match was cancelled, so there’s no attendance to mark.', 409);
      if (summary.lifecycle === 'scheduled') throw new ApiRequestError('You can mark attendance once the match has been played.', 409);
      if (!data().players.some((p) => p.match_id === matchId && p.player_id === playerId)) throw new ApiRequestError('That player wasn’t in this match.', 404);
      if (playerId === summary.organizerId) throw new ApiRequestError('Your own attendance as organizer isn’t marked here.', 422);

      const others = data().attendance.filter((a) => !(a.match_id === matchId && a.player_id === playerId));
      store = { ...data(), attendance: attended === null ? others : [...others, { id: `att_${matchId}_${playerId}`, match_id: matchId, player_id: playerId, attended }] };
      return mockDelay(detail(match, ctx, viewer.id), 300);
    }
    return api.put<MatchDetail>(`/matches/${matchId}/attendance/${playerId}`, { attended });
  },

  /** Marks everyone who hasn't been marked yet as present (a shortcut; individual marks can still be changed). */
  async markAllPresent(viewer: AuthUser, matchId: string): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const match = findMatch(matchId);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      if (summary.relation !== 'organizer') throw new ApiRequestError('Only the organizer can mark attendance.', 403);
      if (summary.lifecycle !== 'completed') throw new ApiRequestError('You can mark attendance once the match has been played.', 409);

      const marked = new Set(data().attendance.filter((a) => a.match_id === matchId).map((a) => a.player_id));
      const unmarked = data().players.filter((p) => p.match_id === matchId && !marked.has(p.player_id) && p.player_id !== summary.organizerId);
      if (unmarked.length === 0) throw new ApiRequestError('Everyone has already been marked.', 409);
      store = { ...data(), attendance: [...data().attendance, ...unmarked.map((p) => ({ id: `att_${matchId}_${p.player_id}`, match_id: matchId, player_id: p.player_id, attended: true }))] };
      return mockDelay(detail(match, ctx, viewer.id), 350);
    }
    return api.post<MatchDetail>(`/matches/${matchId}/attendance/mark-all-present`, {});
  },

  /** Mock-only: a player's recorded attendance and how many matches they played, used for their reliability score. */
  getPlayerHistory(playerId: string): { attended: number; noShows: number; matchesPlayed: number } {
    const ctx = context();
    const played = data().matches.filter((m) => {
      const summary = summarize(m, ctx, playerId);
      return summary?.lifecycle === 'completed' && data().players.some((p) => p.match_id === m.id && p.player_id === playerId);
    });
    const marks = data().attendance.filter((a) => a.player_id === playerId && played.some((m) => m.id === a.match_id));
    return { attended: marks.filter((a) => a.attended).length, noShows: marks.filter((a) => !a.attended).length, matchesPlayed: played.length };
  },

  /** Mock-only: the sports of a player's latest played matches, newest first. */
  peekPlayedSports(playerId: string, limit: number): string[] {
    const ctx = context();
    return data()
      .matches.map((m) => summarize(m, ctx, playerId))
      .filter((m): m is MatchSummary => m !== null && m.lifecycle === 'completed' && data().players.some((p) => p.match_id === m.id && p.player_id === playerId))
      .sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`))
      .slice(0, limit)
      .map((m) => m.sportId);
  },

  /** Mock-only: have these two players been in the same match that has since been played? (Gate for player reviews.) */
  havePlayedTogether(a: string, b: string): boolean {
    const ctx = context();
    return data().matches.some((m) => {
      const ids = data().players.filter((p) => p.match_id === m.id).map((p) => p.player_id);
      return ids.includes(a) && ids.includes(b) && summarize(m, ctx, a)?.lifecycle === 'completed';
    });
  },

  /** A player's recent played matches (newest first), each with that player's attendance. */
  async listPlayerMatches(playerId: string, viewer: AuthUser, limit = 5): Promise<RecentMatchView[]> {
    if (communityMock()) {
      const ctx = context();
      const recent = data()
        .matches.map((m) => summarize(m, ctx, viewer.id))
        .filter((m): m is MatchSummary => m !== null && m.lifecycle === 'completed' && data().players.some((p) => p.match_id === m.id && p.player_id === playerId))
        .sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`))
        .slice(0, limit)
        .map((match) => {
          const mark = data().attendance.find((a) => a.match_id === match.id && a.player_id === playerId);
          return { match, attendance: (mark ? (mark.attended ? 'present' : 'absent') : 'not_marked') as PlayerAttendance };
        });
      return mockDelay(recent, 300);
    }
    return api.get<RecentMatchView[]>(`/players/${playerId}/matches`, { params: { limit } });
  },

  /** Cancels the match but not the court booking: the organizer still holds the court. */
  async cancelMatch(viewer: AuthUser, matchId: string): Promise<MatchDetail> {
    if (communityMock()) {
      const ctx = context();
      const match = findMatch(matchId);
      const summary = summarize(match, ctx, viewer.id);
      if (!summary) throw new ApiRequestError('This match is no longer available.', 404);
      if (summary.relation !== 'organizer') throw new ApiRequestError('Only the organizer can cancel this match.', 403);
      requireScheduled(summary);

      match.cancelledByOrganizer = true;
      data()
        .players.filter((p) => p.match_id === matchId && p.player_id !== viewer.id)
        .forEach((p) => notifyUser(p.player_id, 'match', 'Match cancelled', `${summary.organizerName} cancelled ${match.title}.`, `/matches/${matchId}`));
      return mockDelay(detail(match, ctx, viewer.id), 400);
    }
    return api.patch<MatchDetail>(`/matches/${matchId}/cancel`, {});
  },
};
