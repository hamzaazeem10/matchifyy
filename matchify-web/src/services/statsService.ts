import { api, isLive } from './api';
import { discoveryService } from './discoveryService';
import { PLAYER_POOL } from '@/data/bookingsData';

/** Real platform numbers for the public landing page. */
export interface PublicStats {
  facilities: number;
  players: number;
  gamesPlayed: number;
  openMatches: number;
}

export const statsService = {
  async publicStats(): Promise<PublicStats> {
    if (isLive('venues')) return api.get<PublicStats>('/stats/public');
    // Demo mode: counted from the demo data.
    const [facilities, { bookingService }] = await Promise.all([discoveryService.search({ pageSize: 1 }), import('./bookingService')]);
    const done = await bookingService.list({ status: 'completed', pageSize: 1 });
    return { facilities: facilities.total, players: PLAYER_POOL.length, gamesPlayed: done.total, openMatches: 0 };
  },
};
