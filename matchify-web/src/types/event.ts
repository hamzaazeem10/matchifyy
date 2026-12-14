import type { Region } from './discovery';

/** Something happening soon: a tournament, or a match people can join. GET /events/upcoming. */
export interface UpcomingEvent {
  id: string;
  kind: 'tournament' | 'match';
  title: string;
  sportId: string;
  sportName: string;
  facilityId: string;
  facilityName: string;
  area: string;
  region: Region;
  date: string; // YYYY-MM-DD (a tournament's first day)
  endDate?: string;
  startTime?: string; // HH:MM, matches only
  endTime?: string;
  /** open: people or teams can still join. */
  state: 'open' | 'closed' | 'in_progress';
  /** Teams registered or players joined, out of `capacity`. */
  filled: number;
  capacity: number;
  /** The viewer is in it (their match, or a tournament one of their teams entered). */
  mine: boolean;
  path: string;
}

export interface UpcomingEventsQuery {
  sportId?: string;
  kind?: 'tournament' | 'match' | 'all';
  days?: number;
  limit?: number;
}
