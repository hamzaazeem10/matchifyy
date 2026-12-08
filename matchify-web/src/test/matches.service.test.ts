import { describe, expect, it } from 'vitest';
import { matchService } from '@/services/matchService';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { notificationService } from '@/services/notificationService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser, MatchSummary } from '@/types';

const player = DEMO_ACCOUNTS.player;
const captain = DEMO_ACCOUNTS.team_captain;
const extra: AuthUser = { id: 'usr_extra_1', full_name: 'Extra Player', email: 'extra@example.com', role: 'player' }; // not a demo user: gets no notifications

const all = async (scope: 'find' | 'mine', viewer: AuthUser = player, query: Parameters<typeof matchService.list>[0] = {}) =>
  (await matchService.list({ scope, pageSize: 1000, ...query }, viewer)).data;

let counter = 0;
/** A fresh booking by `who` at Green Valley Arena, which can host a new match. */
async function freshBooking(who: AuthUser = player, daysAhead = 3) {
  const date = addDaysISO(todayISO(), daysAhead);
  const slot = (await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots)[0];
  expect(slot, 'expected an open slot').toBeTruthy();
  return (await bookingService.createBooking(who, { slotId: slot.id, method: 'cash', idempotencyKey: `match-test-${++counter}` })).booking;
}

/** A new match organised by `who`, with the given capacity. */
async function newMatch(who: AuthUser = player, maxPlayers = 2) {
  const booking = await freshBooking(who);
  const detail = await matchService.create(who, { bookingId: booking.id, title: 'Test kick-about', skillLevel: 'Intermediate', maxPlayers, description: 'Friendly game' });
  return { booking, match: detail };
}

const latest = async (role: 'player' | 'team_captain') => (await notificationService.getAll(role))[0];

describe('seeded matches', () => {
  it('are all real: linked to a booking, with the organizer playing and never over capacity', async () => {
    const found = await all('find', extra, { onlyWithSpots: false });
    expect(found.length).toBeGreaterThan(10);
    for (const m of found.slice(0, 6)) { // each lookup carries a simulated network delay, so keep the sample small
      const detail = await matchService.getById(m.id, extra);
      expect(detail.players.some((p) => p.isOrganizer && p.playerId === detail.organizerId)).toBe(true);
      expect(detail.playersCount).toBe(detail.players.length);
      expect(detail.playersCount).toBeLessThanOrEqual(detail.maxPlayers);
      expect(detail.spotsLeft).toBe(detail.maxPlayers - detail.playersCount);
      expect(['Beginner', 'Intermediate', 'Advanced']).toContain(detail.skillLevel);
      const booking = await bookingService.getById(detail.bookingId);
      expect(booking.player_id).toBe(detail.organizerId);
    }
  });

  it('involve the demo player in every way: organising some, playing in some, waiting on some', async () => {
    const mine = await all('mine');
    expect(mine.some((m) => m.relation === 'organizer')).toBe(true);
    expect((await matchService.listMyRequests(player)).length).toBeGreaterThan(0);
  });
});

describe('finding matches', () => {
  it('shows upcoming matches the player could join, soonest first, never their own', async () => {
    const list = await all('find');
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((m) => m.lifecycle === 'scheduled' && (m.relation === 'none' || m.relation === 'requested'))).toBe(true);
    const times = list.map((m) => `${m.date}${m.startTime}`);
    expect(times).toEqual([...times].sort());
  });

  it('filters by sport, skill, city and spots, and searches', async () => {
    const base = await all('find');
    const sport = base[0].sportId;
    expect((await all('find', player, { sportId: sport })).every((m) => m.sportId === sport)).toBe(true);
    expect((await all('find', player, { skillLevel: 'Advanced' })).every((m) => m.skillLevel === 'Advanced')).toBe(true);
    expect((await all('find', player, { region: 'Rawalpindi' })).every((m) => m.region === 'Rawalpindi')).toBe(true);
    expect((await all('find', player, { onlyWithSpots: true })).every((m) => m.spotsLeft > 0)).toBe(true);
    expect((await all('find', player, { search: base[0].facilityName })).every((m) => m.facilityName === base[0].facilityName)).toBe(true);
    expect(await all('find', player, { search: 'zzz-nothing' })).toEqual([]);
  });

  it('paginates', async () => {
    const page1 = await matchService.list({ scope: 'find', pageSize: 3, page: 1 }, player);
    const page2 = await matchService.list({ scope: 'find', pageSize: 3, page: 2 }, player);
    expect(page1.data).toHaveLength(3);
    expect(page2.data[0].id).not.toBe(page1.data[0].id);
  });

  it('lists my matches with upcoming first, then finished ones', async () => {
    const mine = await all('mine');
    expect(mine.every((m) => m.relation === 'organizer' || m.relation === 'player')).toBe(true);
    const firstFinished = mine.findIndex((m) => m.lifecycle !== 'scheduled');
    if (firstFinished >= 0) expect(mine.slice(firstFinished).every((m) => m.lifecycle !== 'scheduled')).toBe(true);
  });

  it('reports not-found for an unknown match', async () => {
    await expect(matchService.getById('nope', player)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('creating a match from a booking', () => {
  it('offers only the player’s own upcoming bookings that have no match yet', async () => {
    const booking = await freshBooking();
    const before = await matchService.listEligibleBookings(player);
    expect(before.map((e) => e.booking.id)).toContain(booking.id);
    expect(before.every((e) => e.booking.player_id === player.id && e.maxCapacity >= 2)).toBe(true);
    expect((await matchService.listEligibleBookings(captain)).map((e) => e.booking.id)).not.toContain(booking.id);

    const created = await matchService.create(player, { bookingId: booking.id, title: 'Evening five-a-side', skillLevel: 'Beginner', maxPlayers: 4, description: '' });
    expect((await matchService.listEligibleBookings(player)).map((e) => e.booking.id)).not.toContain(booking.id);
    expect(await matchService.getMatchIdsForBookings([booking.id])).toEqual({ [booking.id]: created.id });
  });

  it('makes the organizer the first player, with the rest of the spots open', async () => {
    const { match } = await newMatch(player, 4);
    expect(match).toMatchObject({ relation: 'organizer', playersCount: 1, spotsLeft: 3, lifecycle: 'scheduled', organizerId: player.id });
    expect(match.players).toHaveLength(1);
    expect((await all('find', captain)).map((m) => m.id)).toContain(match.id);
    expect((await all('find', player)).map((m) => m.id)).not.toContain(match.id);
  });

  it('validates the input, and only the booking’s owner can host', async () => {
    const booking = await freshBooking();
    const ok = { bookingId: booking.id, title: 'A fine title', skillLevel: 'Beginner' as const, maxPlayers: 2, description: '' };
    await expect(matchService.create(player, { ...ok, title: 'ab' })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/title/) });
    await expect(matchService.create(player, { ...ok, maxPlayers: 1 })).rejects.toMatchObject({ statusCode: 422 });
    await expect(matchService.create(player, { ...ok, maxPlayers: 99 })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/most this court holds/) });
    await expect(matchService.create(player, { ...ok, maxPlayers: 2.5 })).rejects.toMatchObject({ statusCode: 422 });
    await expect(matchService.create(player, { ...ok, description: 'x'.repeat(301) })).rejects.toMatchObject({ statusCode: 422 });
    await expect(matchService.create(captain, ok)).rejects.toMatchObject({ statusCode: 403 });
    await expect(matchService.create(player, { ...ok, bookingId: 'nope' })).rejects.toMatchObject({ statusCode: 404 });

    await matchService.create(player, ok);
    await expect(matchService.create(player, ok)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already has a match/) });
  });

  it('refuses a cancelled booking', async () => {
    const booking = await freshBooking();
    await bookingService.cancel(booking.id);
    await expect(matchService.create(player, { bookingId: booking.id, title: 'Too late', skillLevel: 'Beginner', maxPlayers: 2, description: '' })).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe('asking to join, and the organizer’s answer', () => {
  it('sends a request, tells the organizer, and the organizer alone can see it', async () => {
    const { match } = await newMatch(player, 4);
    const asked = await matchService.requestToJoin(captain, match.id);
    expect(asked).toMatchObject({ relation: 'requested', spotsLeft: 3 });
    expect(asked.myRequestId).toBeTruthy();
    expect(asked.requests).toEqual([]); // requesters don't see each other's requests

    expect(await latest('player')).toMatchObject({ category: 'join_request', title: 'New join request', actionPath: `/matches/${match.id}` });
    const asOrganizer = await matchService.getById(match.id, player);
    expect(asOrganizer.pendingRequestsCount).toBe(1);
    expect(asOrganizer.requests).toMatchObject([{ playerId: captain.id, status: 'pending' }]);
  });

  it('accepting adds the player, tells them, and the match fills up', async () => {
    const { match } = await newMatch(player, 2);
    const asked = await matchService.requestToJoin(captain, match.id);
    const accepted = await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');
    expect(accepted).toMatchObject({ playersCount: 2, spotsLeft: 0 });
    expect(accepted.players.map((p) => p.playerId)).toContain(captain.id);
    expect(await latest('team_captain')).toMatchObject({ title: 'Request accepted' });
    expect((await matchService.getById(match.id, captain)).relation).toBe('player');
    expect(asked.relation).toBe('requested');
  });

  it('never goes past the number of players, even with requests already waiting', async () => {
    const { match } = await newMatch(player, 2);
    await matchService.requestToJoin(captain, match.id);
    await matchService.requestToJoin(extra, match.id);
    const [first, second] = (await matchService.getById(match.id, player)).requests.sort((a, b) => a.playerId.localeCompare(b.playerId));

    await matchService.respond(player, first.id, 'accepted'); // fills the last spot
    await expect(matchService.respond(player, second.id, 'accepted')).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/match is full/) });
    expect((await matchService.getById(match.id, player)).playersCount).toBe(2);
    await expect(matchService.requestToJoin({ ...extra, id: 'usr_extra_2' }, match.id)).rejects.toMatchObject({ message: expect.stringMatching(/full/) });
    await matchService.respond(player, second.id, 'rejected'); // declining is still fine
  });

  it('declining tells the player and blocks asking again', async () => {
    const { match } = await newMatch(player, 4);
    await matchService.requestToJoin(captain, match.id);
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'rejected');
    expect(await latest('team_captain')).toMatchObject({ title: 'Request declined' });
    await expect(matchService.requestToJoin(captain, match.id)).rejects.toMatchObject({ message: expect.stringMatching(/declined/) });
  });

  it('blocks duplicates, asking to join your own match, and joining twice', async () => {
    const { match } = await newMatch(player, 4);
    await expect(matchService.requestToJoin(player, match.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/organising/) });
    await matchService.requestToJoin(captain, match.id);
    await expect(matchService.requestToJoin(captain, match.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already asked/) });
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');
    await expect(matchService.requestToJoin(captain, match.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already in/) });
  });

  it('lets only the organizer answer, and only once', async () => {
    const { match } = await newMatch(player, 4);
    await matchService.requestToJoin(captain, match.id);
    const requestId = (await matchService.getById(match.id, player)).requests[0].id;
    await expect(matchService.respond(captain, requestId, 'accepted')).rejects.toMatchObject({ statusCode: 403 });
    await matchService.respond(player, requestId, 'rejected');
    await expect(matchService.respond(player, requestId, 'accepted')).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already rejected/) });
  });

  it('lets a player withdraw their own pending request, and no one else’s', async () => {
    const { match } = await newMatch(player, 4);
    const asked = await matchService.requestToJoin(captain, match.id);
    await expect(matchService.withdrawRequest(extra, asked.myRequestId as string)).rejects.toMatchObject({ statusCode: 403 });
    await matchService.withdrawRequest(captain, asked.myRequestId as string);
    expect((await matchService.getById(match.id, player)).requests).toEqual([]);
    expect((await matchService.getById(match.id, captain)).relation).toBe('none');
    await matchService.requestToJoin(captain, match.id); // free to ask again after withdrawing
  });

  it('keeps the player’s request history', async () => {
    const { match } = await newMatch(player, 4);
    await matchService.requestToJoin(captain, match.id);
    const mine = await matchService.listMyRequests(captain);
    expect(mine[0]).toMatchObject({ status: 'pending', match: { id: match.id } });
  });

  it('does not notify the demo accounts about activity on a seeded organizer’s match', async () => {
    const seeded = (await all('find', captain, { onlyWithSpots: true })).find((m) => m.organizerId !== player.id && m.organizerId !== captain.id) as MatchSummary;
    const before = [(await notificationService.getAll('player')).length, (await notificationService.getAll('team_captain')).length, (await notificationService.getAll('ground_owner')).length];
    await matchService.requestToJoin(extra, seeded.id);
    const after = [(await notificationService.getAll('player')).length, (await notificationService.getAll('team_captain')).length, (await notificationService.getAll('ground_owner')).length];
    expect(after).toEqual(before);
  });
});

describe('leaving and cancelling', () => {
  it('lets a player leave, frees the spot and tells the organizer; organizers must cancel instead', async () => {
    const { match } = await newMatch(player, 2);
    await matchService.requestToJoin(captain, match.id);
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');

    const left = await matchService.leave(captain, match.id);
    expect(left).toMatchObject({ relation: 'none', playersCount: 1, spotsLeft: 1 });
    expect(await latest('player')).toMatchObject({ title: 'A player left' });
    await expect(matchService.leave(player, match.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/Cancel the match instead/) });
    await expect(matchService.leave(captain, match.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('lets the organizer cancel the match without cancelling the court booking', async () => {
    const { match, booking } = await newMatch(player, 4);
    await matchService.requestToJoin(captain, match.id);
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');

    await expect(matchService.cancelMatch(captain, match.id)).rejects.toMatchObject({ statusCode: 403 });
    const cancelled = await matchService.cancelMatch(player, match.id);
    expect(cancelled.lifecycle).toBe('cancelled');
    expect(cancelled.statusNote).toMatch(/organizer cancelled/);
    expect(await latest('team_captain')).toMatchObject({ title: 'Match cancelled' });
    expect((await bookingService.getById(booking.id)).status).not.toBe('cancelled'); // the organizer still holds the court

    expect((await all('find', extra)).map((m) => m.id)).not.toContain(match.id);
    expect((await all('mine', player)).map((m) => m.id)).toContain(match.id);
    await expect(matchService.requestToJoin(extra, match.id)).rejects.toMatchObject({ message: expect.stringMatching(/cancelled/) });
    await expect(matchService.cancelMatch(player, match.id)).rejects.toMatchObject({ message: expect.stringMatching(/cancelled/) });
    expect((await matchService.listEligibleBookings(player)).map((e) => e.booking.id)).toContain(booking.id); // can host a fresh match
  });

  it('cancels the match, and tells its players, when the court booking is cancelled', async () => {
    const { match, booking } = await newMatch(player, 4);
    await matchService.requestToJoin(captain, match.id);
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');

    await bookingService.cancel(booking.id); // e.g. the facility cancels
    const after = await matchService.getById(match.id, captain);
    expect(after.lifecycle).toBe('cancelled');
    expect(after.statusNote).toMatch(/court booking was cancelled/);
    expect(await latest('team_captain')).toMatchObject({ title: 'Match cancelled' });
    await expect(matchService.requestToJoin(extra, match.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('does not allow acting on a match that has already been played', async () => {
    const done = (await all('mine', player)).find((m) => m.lifecycle === 'completed') as MatchSummary;
    expect(done).toBeTruthy();
    await expect(matchService.requestToJoin(extra, done.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already been played/) });
    // The organizer can't cancel it and a player can't leave it: it's history now.
    const finish = done.relation === 'organizer' ? matchService.cancelMatch(player, done.id) : matchService.leave(player, done.id);
    await expect(finish).rejects.toMatchObject({ message: expect.stringMatching(/already been played/) });
  });

  it('never dates a seeded request or join in the future', async () => {
    const mine = await matchService.listMyRequests(player);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => new Date(r.createdAt).getTime() <= Date.now())).toBe(true);
  });
});
