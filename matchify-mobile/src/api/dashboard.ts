import { api } from './client';
import type { Booking, MatchSummary, Paginated, PlayerDashboard } from './types';

/** A player's home screen, put together from the same lists the other tabs show (as the website does). */
export async function playerDashboard(playerId: string, signal?: AbortSignal): Promise<PlayerDashboard> {
  const [bookings, matches, played, teams] = await Promise.all([
    api.get<Booking[]>('/bookings/mine', { signal }),
    api.get<Paginated<MatchSummary>>('/matches', { params: { scope: 'mine', page: 1, pageSize: 50 }, signal }),
    api.get<unknown[]>(`/players/${encodeURIComponent(playerId)}/matches`, { params: { limit: 500 }, signal }),
    api.get<unknown[]>(`/players/${encodeURIComponent(playerId)}/teams`, { signal }),
  ]);
  const when = (b: Booking) => `${b.booking_date} ${b.start_time}`;
  const open = bookings.filter((b) => b.status === 'pending' || b.status === 'confirmed').sort((a, b) => when(a).localeCompare(when(b)));
  const scheduled = matches.data.filter((m) => m.lifecycle === 'scheduled'); // the API lists these soonest first
  return {
    stats: {
      totalBookings: bookings.filter((b) => b.status !== 'cancelled').length,
      upcomingMatches: scheduled.length,
      gamesPlayed: played.length,
      teams: teams.length,
    },
    upcomingBooking: open[0] ?? null,
    upcomingMatch: scheduled[0] ?? null,
  };
}
