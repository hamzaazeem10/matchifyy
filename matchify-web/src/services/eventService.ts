import { api, isLive, mockDelay } from './api';
import { matchService } from './matchService';
import { tournamentService } from './tournamentService';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser, UpcomingEvent, UpcomingEventsQuery } from '@/types';

const DEFAULT_DAYS = 30;

/** Soonest first; on one day, tournaments (no start time) before matches. */
export const byWhen = (a: UpcomingEvent, b: UpcomingEvent) => `${a.date}${a.startTime ?? ''}`.localeCompare(`${b.date}${b.startTime ?? ''}`) || a.id.localeCompare(b.id);

/**
 * At most `limit` events, soonest first, without nearby matches pushing out the few tournaments further ahead: every
 * tournament stays, then the player's own matches, then the soonest others. The API does the same.
 */
export function pickEvents(events: UpcomingEvent[], limit: number): UpcomingEvent[] {
  const rank = (e: UpcomingEvent) => (e.kind === 'tournament' ? 0 : e.mine ? 1 : 2);
  return [...events].sort((a, b) => rank(a) - rank(b) || byWhen(a, b)).slice(0, limit).sort(byWhen);
}

export const eventService = {
  /** Tournaments that are open or under way, and matches with room (or the player's own), in the coming days. */
  async upcoming(query: UpcomingEventsQuery, viewer: AuthUser): Promise<UpcomingEvent[]> {
    if (!isLive('community')) {
      const last = addDaysISO(todayISO(), query.days ?? DEFAULT_DAYS);
      const [tournaments, found, mine] = await Promise.all([
        tournamentService.list({ pageSize: 200 }, viewer),
        matchService.list({ scope: 'find', pageSize: 200 }, viewer),
        matchService.list({ scope: 'mine', pageSize: 200 }, viewer),
      ]);
      const events: UpcomingEvent[] = [
        ...tournaments.data
          .filter((t) => (t.status === 'registration' || t.status === 'in_progress') && t.endDate >= todayISO() && t.startDate <= last)
          .map((t): UpcomingEvent => ({
            id: `tournament-${t.id}`, kind: 'tournament', title: t.name, sportId: t.sportId, sportName: t.sportName, facilityId: t.facilityId, facilityName: t.facilityName,
            area: t.area, region: t.region, date: t.startDate, endDate: t.endDate,
            state: t.status === 'in_progress' ? 'in_progress' : t.registrationOpen && t.teamsCount < t.maxTeams ? 'open' : 'closed',
            filled: t.teamsCount, capacity: t.maxTeams, mine: tournamentService.peekIsEntered(t.id, viewer.id), path: `/tournaments/${t.id}`,
          })),
        ...[...found.data, ...mine.data]
          .filter((m) => m.lifecycle === 'scheduled' && m.date <= last && (m.spotsLeft > 0 || m.relation !== 'none'))
          .map((m): UpcomingEvent => ({
            id: `match-${m.id}`, kind: 'match', title: m.title, sportId: m.sportId, sportName: m.sportName, facilityId: m.facilityId, facilityName: m.facilityName,
            area: m.area, region: m.region, date: m.date, startTime: m.startTime, endTime: m.endTime, state: m.spotsLeft > 0 ? 'open' : 'closed',
            filled: m.playersCount, capacity: m.maxPlayers, mine: m.relation === 'organizer' || m.relation === 'player', path: `/matches/${m.id}`,
          })),
      ];
      return mockDelay(
        pickEvents(
          events.filter((e) => (!query.kind || query.kind === 'all' || e.kind === query.kind) && (!query.sportId || query.sportId === 'all' || e.sportId === query.sportId)),
          query.limit ?? 60
        ),
        100
      );
    }
    return api.get<UpcomingEvent[]>('/events/upcoming', { params: { ...query } });
  },
};
