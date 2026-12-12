import { playerDashboard } from '@/api/dashboard';
import { session } from '@/auth/session';
import { answer, resetApi, sessionFor } from './support/api';

it('puts the player’s home together from bookings, matches and teams', async () => {
  resetApi();
  await session.start(sessionFor(1));
  const booking = (id: string, date: string, status: string) => ({ id, booking_date: date, start_time: '18:00', status });
  answer('GET /bookings/mine', {
    json: [booking('1', '2026-12-20', 'confirmed'), booking('2', '2026-12-14', 'pending'), booking('3', '2026-12-13', 'cancelled'), booking('4', '2026-11-01', 'completed')],
  });
  answer('GET /matches?scope=mine&page=1&pageSize=50', { json: { data: [{ id: '9', lifecycle: 'scheduled' }, { id: '8', lifecycle: 'completed' }] } });
  answer('GET /players/7/matches?limit=500', { json: [{}, {}] });
  answer('GET /players/7/teams', { json: [{}] });
  const home = await playerDashboard('7');
  expect(home.upcomingBooking?.id).toBe('2');
  expect(home.upcomingMatch?.id).toBe('9');
  expect(home.stats).toEqual({ totalBookings: 3, upcomingMatches: 1, gamesPlayed: 2, teams: 1 });
});
