import { describe, expect, it } from 'vitest';
import { matchService } from '@/services/matchService';
import { profileService } from '@/services/profileService';
import { authService } from '@/services/authService';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { LOW_RELIABILITY_THRESHOLD, computeReliability } from '@/utils/reliability';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser, MatchDetail } from '@/types';

const player = DEMO_ACCOUNTS.player;
const bilal = playerIdFor('Bilal Ahmed');
const talha = playerIdFor('Talha Mirza');
const daniyal = playerIdFor('Daniyal Shah');

let n = 0;
const newUser = async (name = `Profile Tester ${++n}`): Promise<AuthUser> =>
  (await authService.register({ full_name: name, email: `profile.test.${++n}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;
const asOrganizer = (m: MatchDetail): AuthUser => ({ id: m.organizerId, full_name: m.organizerName, email: 'org@pool.test', role: 'player' });

/** Played matches of a seeded player, in full detail (a few, since each lookup carries a simulated delay). */
async function playedMatches(playerId = bilal, count = 14) {
  const recent = await matchService.listPlayerMatches(playerId, player, count);
  return Promise.all(recent.map((r) => matchService.getById(r.match.id, { ...player, id: playerId })));
}

describe('reliability formula', () => {
  it('starts a new player at 80 and moves with attendance, no-shows and reviews', () => {
    expect(computeReliability({ attended: 0, noShows: 0, ratings: [] })).toMatchObject({ score: 80, tier: 'Good', isNew: true });
    expect(computeReliability({ attended: 20, noShows: 0, ratings: [] })).toMatchObject({ score: 96, tier: 'Excellent', isNew: false });
    expect(computeReliability({ attended: 10, noShows: 5, ratings: [] })).toMatchObject({ score: 56, tier: 'Fair' });
    expect(computeReliability({ attended: 12, noShows: 15, ratings: [] })).toMatchObject({ score: 34, tier: 'Low' });
  });

  it('is monotonic, never leaves 0-100, and lets reviews nudge it by at most 8', () => {
    const base = { attended: 10, noShows: 3 };
    const plain = computeReliability({ ...base, ratings: [] }).score;
    expect(computeReliability({ ...base, attended: 11, ratings: [] }).score).toBeGreaterThan(plain);
    expect(computeReliability({ ...base, noShows: 4, ratings: [] }).score).toBeLessThan(plain);
    expect(computeReliability({ ...base, ratings: [5, 5] }).score - plain).toBe(8);
    expect(computeReliability({ ...base, ratings: [1] }).score - plain).toBe(-8);
    expect(computeReliability({ attended: 80, noShows: 0, ratings: [5] }).score).toBe(100);
    expect(computeReliability({ attended: 0, noShows: 40, ratings: [1] }).score).toBe(0);
  });
});

describe('attendance', () => {
  it('only the organizer of a played match can mark it; everyone sees the marks', async () => {
    // A match someone else organised: which played matches come first depends on the time of day, so don't assume it.
    const match = (await playedMatches()).find((m) => m.organizerId !== player.id) as MatchDetail;
    expect(match.lifecycle).toBe('completed');
    expect(match.players.every((p) => ['present', 'absent', 'not_marked'].includes(p.attendance))).toBe(true);
    expect((await matchService.getById(match.id, asOrganizer(match))).canMarkAttendance).toBe(true);
    expect((await matchService.getById(match.id, player)).canMarkAttendance).toBe(false);
  });

  it('seeds some played matches fully marked and some still waiting for the organizer', async () => {
    const matches = await playedMatches(bilal, 80);
    const unmarked = matches.filter((m) => m.players.every((p) => p.attendance === 'not_marked'));
    const marked = matches.filter((m) => m.players.some((p) => p.attendance !== 'not_marked'));
    expect(unmarked.length).toBeGreaterThan(0);
    expect(marked.length).toBeGreaterThan(0);
  });

  it('lets the organizer mark a player present, absent, or clear it, and it counts toward their record', async () => {
    const match = (await playedMatches(bilal, 80)).find((m) => m.players.every((p) => p.attendance === 'not_marked')) as MatchDetail;
    const organizer = asOrganizer(match);
    const target = match.players.find((p) => !p.isOrganizer)?.playerId as string;
    const before = matchService.getPlayerHistory(target);

    const present = await matchService.setAttendance(organizer, match.id, target, true);
    expect(present.players.find((p) => p.playerId === target)?.attendance).toBe('present');
    expect(matchService.getPlayerHistory(target).attended).toBe(before.attended + 1);

    const absent = await matchService.setAttendance(organizer, match.id, target, false);
    expect(absent.players.find((p) => p.playerId === target)?.attendance).toBe('absent');
    expect(matchService.getPlayerHistory(target)).toMatchObject({ attended: before.attended, noShows: before.noShows + 1 });

    const cleared = await matchService.setAttendance(organizer, match.id, target, null);
    expect(cleared.players.find((p) => p.playerId === target)?.attendance).toBe('not_marked');
    expect(matchService.getPlayerHistory(target)).toMatchObject({ attended: before.attended, noShows: before.noShows });
  });

  it('"mark all present" fills in only the unmarked players, once', async () => {
    const match = (await playedMatches(bilal, 80)).find((m) => m.players.every((p) => p.attendance === 'not_marked') && m.players.length > 2) as MatchDetail;
    const organizer = asOrganizer(match);
    const [first, second] = match.players.filter((p) => !p.isOrganizer);
    await matchService.setAttendance(organizer, match.id, first.playerId, false); // an existing mark must survive
    await expect(matchService.setAttendance(organizer, match.id, match.organizerId, true)).rejects.toMatchObject({ statusCode: 422 });

    const done = await matchService.markAllPresent(organizer, match.id);
    expect(done.players.find((p) => p.playerId === first.playerId)?.attendance).toBe('absent');
    expect(done.players.find((p) => p.playerId === second.playerId)?.attendance).toBe('present');
    expect(done.players.filter((p) => !p.isOrganizer).every((p) => p.attendance !== 'not_marked')).toBe(true);
    await expect(matchService.markAllPresent(organizer, match.id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already been marked/) });
  });

  it('refuses anyone else, players who weren’t there, and matches not yet played', async () => {
    const match = (await playedMatches()).find((m) => m.organizerId !== player.id) as MatchDetail;
    await expect(matchService.setAttendance(player, match.id, match.players[0].playerId, true)).rejects.toMatchObject({ statusCode: 403 });
    await expect(matchService.markAllPresent(player, match.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(matchService.setAttendance(asOrganizer(match), match.id, 'usr_nobody', true)).rejects.toMatchObject({ statusCode: 404 });

    const upcoming = (await matchService.list({ scope: 'find', pageSize: 1 }, player)).data[0];
    const detail = await matchService.getById(upcoming.id, player);
    await expect(matchService.setAttendance(asOrganizer(detail), detail.id, detail.players[0].playerId, true)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/once the match has been played/) });
  });

  it('says so for a cancelled match', async () => {
    const date = addDaysISO(todayISO(), 3);
    const slot = (await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots)[0];
    const booking = (await bookingService.createBooking(player, { slotId: slot.id, method: 'cash', idempotencyKey: 'attendance-cancelled' })).booking;
    const match = await matchService.create(player, { bookingId: booking.id, title: 'Soon cancelled', skillLevel: 'Beginner', maxPlayers: 4, description: '' });
    await matchService.cancelMatch(player, match.id);
    await expect(matchService.setAttendance(player, match.id, player.id, true)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/cancelled/) });
  });
});

describe('profiles and reliability', () => {
  it('computes each player’s score from their recorded attendance and reviews, with nothing hard-coded', async () => {
    for (const id of [bilal, talha, daniyal, player.id]) {
      const profile = await profileService.getProfile(id, player);
      const history = matchService.getPlayerHistory(id);
      expect(profile.reliability).toEqual(computeReliability({ attended: history.attended, noShows: history.noShows, ratings: profile.reviews.map((r) => r.rating) }));
    }
  });

  it('tells reliable and unreliable players apart, and flags the ones below the owner threshold', async () => {
    const scores = await profileService.getReliabilityScores(PLAYER_POOL.map(playerIdFor));
    const values = Object.values(scores).map((s) => s.score);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(30); // a real spread, not everyone at 100
    expect(values.filter((v) => v === 100).length).toBeLessThan(values.length / 2);
    expect(scores[talha].score).toBeLessThan(LOW_RELIABILITY_THRESHOLD);
    expect(scores[daniyal].score).toBeLessThan(LOW_RELIABILITY_THRESHOLD);
    expect(scores[bilal].score).toBeGreaterThan(80);
    expect(Object.values(scores).filter((s) => s.score < LOW_RELIABILITY_THRESHOLD)).toHaveLength(2);
  });

  it('moves a player’s score when attendance is marked', async () => {
    const match = (await playedMatches(bilal, 80)).find((m) => m.players.every((p) => p.attendance === 'not_marked')) as MatchDetail;
    const target = match.players.find((p) => !p.isOrganizer)?.playerId as string;
    const before = (await profileService.getReliabilityScores([target]))[target];
    await matchService.setAttendance(asOrganizer(match), match.id, target, false);
    const after = (await profileService.getReliabilityScores([target]))[target];
    expect(after.noShows).toBe(before.noShows + 1);
    expect(after.score).toBeLessThan(before.score);
  });

  it('assembles a profile: teams, recent played matches, record, skills and reviews', async () => {
    const profile = await profileService.getProfile(bilal, player);
    expect(profile).toMatchObject({ id: bilal, name: 'Bilal Ahmed', isSelf: false });
    expect(new Date(profile.memberSince).getTime()).toBeLessThan(Date.now());
    expect(profile.teams.length).toBeGreaterThan(0);
    expect(profile.recentMatches.length).toBeGreaterThan(0);
    expect(profile.recentMatches.length).toBeLessThanOrEqual(5);
    expect(profile.recentMatches.every((r) => r.match.lifecycle === 'completed')).toBe(true);
    const dates = profile.recentMatches.map((r) => `${r.match.date}${r.match.startTime}`);
    expect(dates).toEqual([...dates].sort().reverse());

    const history = matchService.getPlayerHistory(bilal);
    expect(profile.stats).toMatchObject({ matchesPlayed: history.matchesPlayed, teamsCount: profile.teams.length });
    expect(profile.stats.attendanceRate).toBe(Math.round((history.attended / (history.attended + history.noShows)) * 100));

    expect(profile.skills.length).toBeGreaterThan(0);
    expect(profile.skills.length).toBeLessThanOrEqual(3);
    const sports = new Set([...profile.recentMatches.map((r) => r.match.sportId), ...profile.teams.map((t) => t.sportId)]);
    expect(profile.skills.every((s) => sports.has(s.sportId))).toBe(true);

    const times = profile.reviews.map((r) => r.createdAt);
    expect(times).toEqual([...times].sort().reverse());
    if (profile.reviews.length > 0) expect(profile.reviewSummary.average).toBeCloseTo(profile.reviews.reduce((t, r) => t + r.rating, 0) / profile.reviews.length, 1);
  });

  it('knows who is asking, and reports unknown players as not found', async () => {
    const me = await profileService.getProfile(player.id, player);
    expect(me).toMatchObject({ isSelf: true, role: 'player' });
    expect(me.canReview).toEqual({ allowed: false, reason: 'This is your own profile.' });
    await expect(profileService.getProfile('usr_nobody', player)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('shows a brand-new player as new, at the starting score', async () => {
    const fresh = await newUser();
    const profile = await profileService.getProfile(fresh.id, player);
    expect(profile.reliability).toMatchObject({ score: 80, isNew: true, attended: 0, noShows: 0 });
    expect(profile).toMatchObject({ stats: { matchesPlayed: 0, attendanceRate: null }, recentMatches: [], reviewSummary: { average: null, count: 0 } });
  });
});

describe('player reviews', () => {
  /** Someone the demo player has played a match with, and hasn't reviewed yet. */
  async function coPlayer() {
    for (const m of await playedMatches(player.id, 15)) {
      for (const p of m.players) {
        if (p.playerId === player.id) continue;
        if ((await profileService.getProfile(p.playerId, player)).canReview.allowed) return p.playerId;
      }
    }
    throw new Error('expected the demo player to have a co-player they have not reviewed');
  }

  it('is only open to people who have played a match together, and never to yourself', async () => {
    const stranger = await newUser();
    expect((await profileService.getProfile(bilal, stranger)).canReview).toEqual({ allowed: false, reason: 'You can review players after you’ve played a match with them.' });
    expect((await profileService.getProfile(stranger.id, stranger)).canReview.allowed).toBe(false);
    expect((await profileService.getProfile(await coPlayer(), player)).canReview).toEqual({ allowed: true });
    await expect(profileService.createReview(stranger, bilal, { rating: 5, comment: 'Great' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('adds a review that shows first, updates the average, and changes their reliability', async () => {
    const target = await coPlayer();
    const before = await profileService.getProfile(target, player);
    const reviews = await profileService.createReview(player, target, { rating: 5, comment: '  Brilliant to play with.  ' });
    expect(reviews[0]).toMatchObject({ reviewerId: player.id, reviewerName: player.full_name, rating: 5, comment: 'Brilliant to play with.' });

    const after = await profileService.getProfile(target, player);
    expect(after.reviewSummary.count).toBe(before.reviewSummary.count + 1);
    expect(after.reliability.reviewsCount).toBe(before.reliability.reviewsCount + 1);
    expect(after.canReview).toEqual({ allowed: false, reason: 'You’ve already reviewed this player.' });
    await expect(profileService.createReview(player, target, { rating: 4, comment: '' })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already reviewed/) });
  });

  it('validates the rating and the comment', async () => {
    const target = await coPlayer();
    for (const rating of [0, 6, 2.5, Number.NaN]) {
      await expect(profileService.createReview(player, target, { rating, comment: '' })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/1 to 5/) });
    }
    await expect(profileService.createReview(player, target, { rating: 5, comment: 'x'.repeat(301) })).rejects.toMatchObject({ statusCode: 422 });
  });

  it('gives reliability scores for any set of players, ignoring duplicates', async () => {
    const scores = await profileService.getReliabilityScores([bilal, bilal, talha]);
    expect(Object.keys(scores).sort()).toEqual([bilal, talha].sort());
  });
});
