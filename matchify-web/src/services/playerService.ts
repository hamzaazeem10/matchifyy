import { mockDelay, USE_MOCK_DATA } from './api';
import { bookingService } from './bookingService';
import { matchService } from './matchService';
import { teamService } from './teamService';
import { formatPKR } from '@/utils/formatters';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type { AuthUser, BookingWithDetails, PlayerActivityItem, PlayerDashboardData, PlayerPerformancePoint } from '@/types';

// ---------------------------------------------------------------------------
// MOCK COMPOSITION. In production one endpoint (`GET /players/me/dashboard`) returns this. Here it is computed from the
// same bookings, matches and teams every other page uses, so it can never disagree with them.
// ---------------------------------------------------------------------------

const MONTH = (iso: string) => iso.slice(0, 7); // YYYY-MM

function lastMonths(count: number): { key: string; label: string }[] {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1);
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString('en-GB', { month: 'short' }) };
  });
}

function buildActivity(bookings: BookingWithDetails[], invitations: { id: string; createdAt: string; team: { name: string; captainName: string } }[]): PlayerActivityItem[] {
  const now = Date.now();
  const items: PlayerActivityItem[] = [];
  bookings.forEach((b) =>
    b.history.forEach((e) => {
      if (new Date(e.at).getTime() > now) return;
      if (e.label === 'Confirmed by facility' || e.label === 'Confirmed automatically') items.push({ id: `${b.id}_${e.id}`, type: 'booking_confirmed', description: `Your booking at ${b.facilityName} (${b.courtName}) was confirmed`, timestamp: e.at });
      if (e.label === 'Payment received') items.push({ id: `${b.id}_${e.id}`, type: 'payment_completed', description: `Payment of ${formatPKR(b.payment.amount)} received for ${b.facilityName}`, timestamp: e.at });
    })
  );
  invitations.forEach((i) => items.push({ id: i.id, type: 'team_invitation', description: `${i.team.captainName} invited you to join ${i.team.name}`, timestamp: i.createdAt }));
  return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 6);
}

export const playerService = {
  /**
   * Built from the bookings, matches and teams services, each of which talks to the backend when its module is live
   * (there is no separate dashboard endpoint), so this works the same in demo mode and with VITE_LIVE_MODULES=all.
   */
  async getDashboard(viewer: AuthUser): Promise<PlayerDashboardData> {
    {
      const [bookings, mine, teams, invitations, played] = await Promise.all([
        bookingService.listForPlayer(viewer),
        matchService.list({ scope: 'mine', pageSize: 500 }, viewer),
        teamService.listTeamsOf(viewer.id, viewer),
        teamService.listMyInvitations(viewer),
        matchService.listPlayerMatches(viewer.id, viewer, 500),
      ]);

      const live = bookings.filter((b) => b.status !== 'cancelled');
      const nextBooking = live
        .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && !hasTimePassed(b.booking_date, b.start_time))
        .sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`))[0];
      const upcoming = mine.data.filter((m) => m.lifecycle === 'scheduled');
      const nextMatch = upcoming[0]; // the service lists upcoming matches soonest first
      const teamPlayed = teams.reduce((t, x) => t + x.stats.played, 0);
      const teamWins = teams.reduce((t, x) => t + x.stats.wins, 0);

      const months = lastMonths(6);
      const performance: PlayerPerformancePoint[] = months.map(({ key, label }) => ({
        month: label,
        games: played.filter((r) => MONTH(r.match.date) === key).length,
        spent: live.filter((b) => b.payment.status === 'paid' && MONTH(b.booking_date) === key).reduce((t, b) => t + b.payment.amount, 0),
      }));

      return mockDelay(
        {
          stats: {
            totalBookings: live.length,
            upcomingMatches: upcoming.filter((m) => m.date <= addDaysISO(todayISO(), 7)).length,
            gamesPlayed: played.length,
            amountSpent: live.filter((b) => b.payment.status === 'paid').reduce((t, b) => t + b.payment.amount, 0),
            teams: teams.length,
            winRate: teamPlayed > 0 ? Math.round((teamWins / teamPlayed) * 100) : 0,
          },
          upcomingBooking: nextBooking && {
            id: nextBooking.id,
            facilityName: nextBooking.facilityName,
            courtName: nextBooking.courtName,
            sportName: nextBooking.sportName,
            date: nextBooking.booking_date,
            startTime: nextBooking.start_time,
            endTime: nextBooking.end_time,
            price: nextBooking.total_amount,
            status: nextBooking.status,
            paymentStatus: nextBooking.payment.status,
          },
          upcomingMatch: nextMatch && {
            id: nextMatch.id,
            sportName: nextMatch.sportName,
            facilityName: nextMatch.facilityName,
            courtName: nextMatch.courtName,
            date: nextMatch.date,
            startTime: nextMatch.startTime,
            skillLevel: nextMatch.skillLevel,
            playersJoined: nextMatch.playersCount,
            playersRequired: nextMatch.maxPlayers,
            organizer: nextMatch.organizerName,
          },
          activity: buildActivity(bookings, invitations),
          performance,
        },
        USE_MOCK_DATA ? 450 : 0
      );
    }
  },
};
