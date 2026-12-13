import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderApp, signInAs } from '@/test/renderApp';
import { authService } from '@/services/authService';
import { postMockWallet } from '@/services/walletService';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { matchService } from '@/services/matchService';
import { playerService } from '@/services/playerService';
import { teamService } from '@/services/teamService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type { AuthUser } from '@/types';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const sum = (nums: number[]) => nums.reduce((t, n) => t + n, 0);

describe('player dashboard data — recomputed from the raw records', () => {
  it('reports bookings, spending, teams and games that match what the other pages show', async () => {
    const d = await playerService.getDashboard(player);
    const bookings = await bookingService.listForPlayer(player);
    const live = bookings.filter((b) => b.status !== 'cancelled');

    expect(d.stats.totalBookings).toBe(live.length);
    expect(d.stats.amountSpent).toBe(sum(live.filter((b) => b.payment.status === 'paid').map((b) => b.payment.amount)));
    expect(d.stats.teams).toBe((await teamService.listTeamsOf(player.id, player)).length);
    expect(d.stats.teams).toBe(2);
    expect(d.stats.gamesPlayed).toBe(matchService.getPlayerHistory(player.id).matchesPlayed);

    const teams = await teamService.listTeamsOf(player.id, player);
    const played = sum(teams.map((t) => t.stats.played));
    expect(d.stats.winRate).toBe(Math.round((sum(teams.map((t) => t.stats.wins)) / played) * 100));
  });

  it('shows the soonest upcoming booking and match', async () => {
    const d = await playerService.getDashboard(player);
    const upcoming = (await bookingService.listForPlayer(player))
      .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && !hasTimePassed(b.booking_date, b.start_time))
      .sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`));
    expect(d.upcomingBooking?.id).toBe(upcoming[0]?.id);

    const nextMatch = (await matchService.list({ scope: 'mine', pageSize: 500 }, player)).data.find((m) => m.lifecycle === 'scheduled');
    expect(d.upcomingMatch?.id).toBe(nextMatch?.id);
    if (nextMatch) expect(d.upcomingMatch).toMatchObject({ playersJoined: nextMatch.playersCount, playersRequired: nextMatch.maxPlayers, organizer: nextMatch.organizerName });
  });

  it('lists recent activity newest first and never from the future', async () => {
    const { activity } = await playerService.getDashboard(player);
    expect(activity.length).toBeGreaterThan(0);
    expect(activity.length).toBeLessThanOrEqual(6);
    const times = activity.map((a) => a.timestamp);
    expect(times).toEqual([...times].sort().reverse());
    expect(times.every((t) => new Date(t).getTime() <= Date.now() + 5_000)).toBe(true);
  });

  it('puts a brand-new team invitation at the top of the feed', async () => {
    const team = await teamService.create(DEMO_ACCOUNTS.team_captain, { name: 'Dashboard Invite FC', sportId: 'sport_futsal' });
    await teamService.invite(DEMO_ACCOUNTS.team_captain, team.id, player.id);
    const { activity } = await playerService.getDashboard(player);
    expect(activity[0]).toMatchObject({ type: 'team_invitation', description: 'Usman Malik invited you to join Dashboard Invite FC' });
  });

  it('builds a six-month chart whose totals agree with the stats', async () => {
    const d = await playerService.getDashboard(player);
    expect(d.performance).toHaveLength(6);
    expect(sum(d.performance.map((p) => p.spent))).toBe(d.stats.amountSpent);
    expect(sum(d.performance.map((p) => p.games))).toBe(d.stats.gamesPlayed);
  });

  it('reacts when the player books and when they cancel, refund included', async () => {
    const before = await playerService.getDashboard(player);
    const date = addDaysISO(todayISO(), 4);
    const slot = (await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots)[0];
    postMockWallet(player.id, slot.price, 'topup', 'dash-live-fund', 'Test top-up'); // demo bookings are paid from the wallet
    const { booking } = await bookingService.createBooking(player, { slotId: slot.id, method: 'wallet', idempotencyKey: 'dash-live-1' });

    const booked = await playerService.getDashboard(player);
    expect(booked.stats.totalBookings).toBe(before.stats.totalBookings + 1);
    expect(booked.stats.amountSpent).toBe(before.stats.amountSpent + booking.payment.amount);
    expect(booked.activity.some((a) => a.type === 'payment_completed' && a.description.includes(booking.facilityName))).toBe(true);

    await bookingService.cancelByPlayer(player, booking.id);
    const cancelled = await playerService.getDashboard(player);
    expect(cancelled.stats.totalBookings).toBe(before.stats.totalBookings);
    expect(cancelled.stats.amountSpent).toBe(before.stats.amountSpent); // refunded, so no longer spent
  });

  it('shows a brand-new player zeros and empty states rather than someone else’s numbers', async () => {
    const fresh: AuthUser = (await authService.register({ full_name: 'Fresh Player', email: 'fresh.dash@example.com', phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;
    const d = await playerService.getDashboard(fresh);
    expect(d.stats).toEqual({ totalBookings: 0, upcomingMatches: 0, gamesPlayed: 0, amountSpent: 0, teams: 0, winRate: 0 });
    expect(d).toMatchObject({ upcomingBooking: undefined, upcomingMatch: undefined, activity: [] });
  });
});

describe('player dashboard page', () => {
  it('shows live figures, links the cards to the real pages, and recommends bookable facilities', async () => {
    signInAs('player');
    renderApp('/dashboard');
    expect(await screen.findByText('Total bookings', {}, WAIT)).toBeTruthy();
    ['Upcoming matches', 'Games played', 'Amount spent', 'Teams', 'Win rate'].forEach((label) => expect(screen.getAllByText(label).length).toBeGreaterThan(0)); // ('Games played' is also in the chart legend)
    expect(screen.getByText('Your teams’ record')).toBeTruthy();
    expect((await screen.findByRole('link', { name: 'View my bookings' }, WAIT)).getAttribute('href')).toBe('/my-bookings');
    expect(screen.getByRole('link', { name: 'View match' }).getAttribute('href')).toMatch(/^\/matches\/mch_/);
    expect((await screen.findAllByRole('link', { name: /\/ hr/ }, WAIT)).length).toBeGreaterThan(0);
  });

  it('points a brand-new player to what to do first', async () => {
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: 'usr_dash_new', full_name: 'Newcomer Nia', email: 'nia@example.com', role: 'player' }, token: 'test-token' }));
    renderApp('/dashboard');
    expect(await screen.findByText('No upcoming bookings', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find a court' }).getAttribute('href')).toBe('/discover');
    expect(screen.getByText('No upcoming matches')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find a match' }).getAttribute('href')).toBe('/matches');
    await waitFor(() => expect(screen.queryByLabelText('Loading dashboard')).toBeNull(), WAIT);
  });
});
