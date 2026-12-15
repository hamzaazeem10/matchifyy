import { describe, expect, it } from 'vitest';
import { adminService } from '@/services/adminService';
import { authService } from '@/services/authService';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { groundService } from '@/services/groundService';
import { matchService } from '@/services/matchService';
import { notificationService } from '@/services/notificationService';
import { profileService } from '@/services/profileService';
import { reviewService } from '@/services/reviewService';
import { tournamentService } from '@/services/tournamentService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { approvals, suspensions } from '@/data/moderation';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser } from '@/types';

const admin = DEMO_ACCOUNTS.admin;
const owner = DEMO_ACCOUNTS.ground_owner;
const player = DEMO_ACCOUNTS.player;

let n = 0;
const register = async (name = `Admin Test ${++n}`, role: 'player' | 'team_captain' = 'player'): Promise<AuthUser> =>
  (await authService.register({ full_name: name, email: `admin.test.${++n}.${Date.now()}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role })).user;

const facilityForm = (name: string) => ({ name, description: 'A test facility', address: '1 Test Road', city: 'F-8, Islamabad', phone: '051 1234567', email: 'test@example.com', latitude: '33.71', longitude: '73.03', sportIds: ['sport_futsal'], status: 'active' as const });
const newPendingFacility = async () => (await groundService.create(facilityForm(`Pending Arena ${++n}`), [])).id;

describe('only admins', () => {
  it('can use any admin function; everyone else is refused', async () => {
    for (const who of [player, owner]) {
      await expect(adminService.getOverview(who)).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.listUsers({}, who)).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.setUserSuspended(who, player.id, true, 'Because I said so')).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.listFacilities({}, who)).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.decideFacility(who, 'grd_001', 'approved')).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.setFacilityStatus(who, 'grd_001', 'inactive')).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.listReviews({}, who)).rejects.toMatchObject({ statusCode: 403 });
      await expect(adminService.removeReview(who, { id: 'x', kind: 'facility' })).rejects.toMatchObject({ statusCode: 403 });
    }
  });
});

describe('platform overview — recomputed from raw records', () => {
  it('counts users, facilities, this month’s bookings and revenue, matches and tournaments', async () => {
    const o = await adminService.getOverview(admin);
    const month = new Date().toISOString().slice(0, 7);
    const bookings = bookingService.getSnapshot().filter((b) => b.booking_date.startsWith(month) && b.status !== 'cancelled');

    const knownUsers = new Set([...PLAYER_POOL.map(playerIdFor), ...Object.values(DEMO_ACCOUNTS).map((u) => u.id)]);
    expect(o.stats.totalUsers).toBe(knownUsers.size);
    expect(o.stats.totalFacilities).toBe(groundService.getSnapshot().length);
    expect(o.stats.bookingsThisMonth).toBe(bookings.length);
    expect(o.stats.platformRevenue).toBe(bookings.filter((b) => b.payment.status === 'paid').reduce((t, b) => t + b.payment.amount, 0));
    expect(o.stats.activeMatches).toBe((await matchService.list({ scope: 'find', onlyWithSpots: false, pageSize: 1 }, admin)).total);
    expect(o.stats.openTournaments).toBe((await tournamentService.list({ pageSize: 100 }, admin)).data.filter((t) => t.status !== 'completed').length);
    expect(o.pendingFacilities).toEqual([]);
  });

  it('counts a new sign-up straight away and lists them first among recent users', async () => {
    const before = (await adminService.getOverview(admin)).stats.totalUsers;
    const fresh = await register('Zed Newcomer');
    const after = await adminService.getOverview(admin);
    expect(after.stats.totalUsers).toBe(before + 1);
    expect(after.recentUsers[0]).toMatchObject({ id: fresh.id, fullName: 'Zed Newcomer', role: 'player', status: 'active' });
    expect(after.recentUsers).toHaveLength(5);
  });
});

describe('users', () => {
  it('lists everyone once, newest first, with a role, email and (for players) a reliability score', async () => {
    const all = (await adminService.listUsers({ pageSize: 100 }, admin)).data;
    expect(new Set(all.map((u) => u.id)).size).toBe(all.length);
    const times = all.map((u) => u.joinedAt);
    expect(times).toEqual([...times].sort().reverse());

    const ahmed = all.filter((u) => u.fullName === 'Ahmed Khan');
    expect(ahmed).toHaveLength(1); // the demo account, not a duplicate of the seeded player
    expect(ahmed[0]).toMatchObject({ email: 'player@matchify.app', role: 'player' });
    expect(all.find((u) => u.fullName === 'Hira Baig')?.role).toBe('team_captain'); // she captains a seeded team
    expect(all.find((u) => u.id === owner.id)?.reliabilityScore).toBeUndefined();
    expect(all.find((u) => u.id === admin.id)?.reliabilityScore).toBeUndefined();
    expect(all.find((u) => u.fullName === 'Talha Mirza')?.reliabilityScore).toBeLessThan(40);
  });

  it('filters by role, status and search, and paginates', async () => {
    expect((await adminService.listUsers({ role: 'ground_owner', pageSize: 100 }, admin)).data.every((u) => u.role === 'ground_owner')).toBe(true);
    const hamzas = (await adminService.listUsers({ search: 'hamza', pageSize: 100 }, admin)).data.map((u) => u.fullName);
    expect(hamzas).toContain('Hamza Ali');
    expect(hamzas.every((name) => /hamza/i.test(name))).toBe(true);
    expect(await adminService.listUsers({ search: 'zzz-nothing' }, admin)).toMatchObject({ total: 0 });
    expect((await adminService.listUsers({ search: 'player@matchify.app' }, admin)).data[0].fullName).toBe('Ahmed Khan');
    const p1 = await adminService.listUsers({ pageSize: 5, page: 1 }, admin);
    const p2 = await adminService.listUsers({ pageSize: 5, page: 2 }, admin);
    expect(p1.data).toHaveLength(5);
    expect(p2.data[0].id).not.toBe(p1.data[0].id);
    expect(p1.totalPages).toBe(Math.ceil(p1.total / 5));
  });

  it('suspends an account with a reason, blocks sign-in until reinstated, and tells them when they’re back', async () => {
    const user = await register('Suspendable Sam');
    const email = user.email;
    await expect(adminService.setUserSuspended(admin, user.id, true, 'abc')).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/at least 5/) });

    const row = await adminService.setUserSuspended(admin, user.id, true, 'Repeated no-shows and abusive messages');
    expect(row).toMatchObject({ status: 'suspended', suspension: { reason: 'Repeated no-shows and abusive messages' } });
    await expect(authService.login({ email, password: 'Matchify2026!' })).rejects.toThrow(/has been suspended/);
    expect((await adminService.listUsers({ status: 'suspended', pageSize: 50 }, admin)).data.map((u) => u.id)).toContain(user.id);
    expect((await adminService.listUsers({ status: 'active', pageSize: 100 }, admin)).data.map((u) => u.id)).not.toContain(user.id);
    await expect(adminService.setUserSuspended(admin, user.id, true, 'Again, for good measure')).rejects.toMatchObject({ statusCode: 409 });

    expect((await adminService.setUserSuspended(admin, user.id, false)).status).toBe('active');
    expect((await authService.login({ email, password: 'Matchify2026!' })).user.id).toBe(user.id);
    expect((await notificationService.getAll('player')).some((x) => x.title === 'Account reinstated')).toBe(true);
    await expect(adminService.setUserSuspended(admin, user.id, false)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('also blocks the demo role cards, but never an admin, yourself, or someone who doesn’t exist', async () => {
    await adminService.setUserSuspended(admin, DEMO_ACCOUNTS.team_captain.id, true, 'Testing the demo block');
    await expect(authService.loginAsDemo('team_captain')).rejects.toThrow(/suspended/);
    suspensions.delete(DEMO_ACCOUNTS.team_captain.id);

    await expect(adminService.setUserSuspended(admin, admin.id, true, 'Suspend myself')).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/own account/) });
    await expect(adminService.setUserSuspended(admin, (await register('Other Admin')).id, true, 'Fine reason')).resolves.toBeTruthy(); // a normal user is fine
    await expect(adminService.setUserSuspended(admin, 'usr_ghost', true, 'No such user')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('facility approval', () => {
  it('holds a newly created facility in a queue, oldest application first, and counts it', async () => {
    const id = await newPendingFacility();
    const list = await adminService.listFacilities({ approval: 'pending' }, admin);
    expect(list.pendingCount).toBeGreaterThanOrEqual(1);
    expect(list.data.map((f) => f.id)).toContain(id);
    expect(list.data.every((f) => f.approval === 'pending')).toBe(true);
    expect((await adminService.getOverview(admin)).pendingFacilities.some((f) => f.id === id)).toBe(true);
    expect((await adminService.listFacilities({ pageSize: 100 }, admin)).data[0].approval).toBe('pending'); // pending first in the full list
  });

  it('keeps an unapproved facility invisible and unbookable, and shows it once approved', async () => {
    const id = 'grd_005'; // an established facility, put back into the queue for this test
    const open = async () => (await discoveryService.search({ pageSize: 50 })).data.some((f) => f.id === id);
    expect(await open()).toBe(true);
    const slotDate = addDaysISO(todayISO(), 2);
    // A slot this player could book (not one clashing with a demo booking they already have that day).
    const slots = (await discoveryService.getAvailability(id, slotDate)).flatMap((c) => c.slots);
    let slot = slots[0];
    for (const s of slots) if ((await bookingService.check(player, s.id)).ok) { slot = s; break; }
    expect(slot).toBeTruthy();

    approvals.set(id, { facilityId: id, ownerId: owner.id, submittedAt: new Date().toISOString(), status: 'pending' });
    expect(await open()).toBe(false);
    await expect(discoveryService.getFacility(id)).rejects.toMatchObject({ statusCode: 404 });
    expect(await discoveryService.getAvailability(id, slotDate)).toEqual([]);
    await expect(bookingService.createBooking(player, { slotId: slot.id, method: 'cash', idempotencyKey: 'approval-blocked' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(tournamentService.create(owner, { facilityId: id, sportId: 'sport_futsal', name: 'Blocked Cup', startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 6), maxTeams: 8 })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/awaiting approval/) });

    await adminService.decideFacility(admin, id, 'approved');
    expect(await open()).toBe(true);
    expect((await bookingService.createBooking(player, { slotId: slot.id, method: 'cash', idempotencyKey: 'approval-ok' })).booking.slot_id).toBe(slot.id);
  });

  it('approves with a notification to the owner, and cannot decide twice', async () => {
    const id = await newPendingFacility();
    const row = await adminService.decideFacility(admin, id, 'approved');
    expect(row.approval).toBe('approved');
    expect((await notificationService.getAll('ground_owner'))[0]).toMatchObject({ title: 'Facility approved', actionPath: '/facilities' });
    await expect(adminService.decideFacility(admin, id, 'approved')).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/isn’t waiting/) });
    await expect(adminService.decideFacility(admin, 'grd_001', 'approved')).rejects.toMatchObject({ statusCode: 409 }); // seeded facilities were never pending
    await expect(adminService.decideFacility(admin, 'nope', 'approved')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects only with a reason, keeps it hidden, and tells the owner why', async () => {
    const id = await newPendingFacility();
    await expect(adminService.decideFacility(admin, id, 'rejected', 'no')).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/at least 5/) });
    const row = await adminService.decideFacility(admin, id, 'rejected', '  Photos and address could not be verified.  ');
    expect(row).toMatchObject({ approval: 'rejected', approvalReason: 'Photos and address could not be verified.' });
    const note = (await notificationService.getAll('ground_owner'))[0];
    expect(note.title).toBe('Facility rejected');
    expect(note.message).toContain('could not be verified');
    expect((await discoveryService.search({ pageSize: 50 })).data.some((f) => f.id === id)).toBe(false);
    expect((await adminService.listFacilities({ approval: 'rejected' }, admin)).data.map((f) => f.id)).toContain(id);
    await expect(adminService.decideFacility(admin, id, 'approved')).rejects.toMatchObject({ statusCode: 409 }); // a rejection stands
  });

  it('lets an admin close and reopen an approved facility, and shows it to players accordingly', async () => {
    const seen = async () => (await discoveryService.search({ pageSize: 50 })).data.some((f) => f.id === 'grd_002');
    expect(await seen()).toBe(true);
    expect((await adminService.setFacilityStatus(admin, 'grd_002', 'inactive')).status).toBe('inactive');
    expect(await seen()).toBe(false);
    expect((await notificationService.getAll('ground_owner'))[0]).toMatchObject({ title: 'Facility deactivated' });
    await adminService.setFacilityStatus(admin, 'grd_002', 'active');
    expect(await seen()).toBe(true);

    const pending = await newPendingFacility();
    await expect(adminService.setFacilityStatus(admin, pending, 'inactive')).rejects.toMatchObject({ statusCode: 409 });
    await expect(adminService.setFacilityStatus(admin, 'nope', 'inactive')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('filters and searches the facility list', async () => {
    const all = (await adminService.listFacilities({ pageSize: 100 }, admin)).data;
    expect((await adminService.listFacilities({ search: 'green valley' }, admin)).data.map((f) => f.name)).toEqual(['Green Valley Arena']);
    expect((await adminService.listFacilities({ approval: 'approved', pageSize: 100 }, admin)).data.every((f) => f.approval === 'approved')).toBe(true);
    expect(all.find((f) => f.id === 'grd_001')).toMatchObject({ approval: 'approved', courtsCount: expect.any(Number) });
  });
});

describe('review moderation', () => {
  it('lists facility and player reviews together, newest first, with filters', async () => {
    const all = (await adminService.listReviews({ pageSize: 500 }, admin)).data;
    expect(all.some((r) => r.kind === 'facility')).toBe(true);
    expect(all.some((r) => r.kind === 'player')).toBe(true);
    const times = all.map((r) => r.createdAt);
    expect(times).toEqual([...times].sort().reverse());

    expect((await adminService.listReviews({ kind: 'player', pageSize: 500 }, admin)).data.every((r) => r.kind === 'player')).toBe(true);
    expect((await adminService.listReviews({ maxRating: 3, pageSize: 500 }, admin)).data.every((r) => r.rating <= 3)).toBe(true);
    const target = all[0];
    expect((await adminService.listReviews({ search: target.reviewerName, pageSize: 500 }, admin)).data.length).toBeGreaterThan(0);
    expect(await adminService.listReviews({ search: 'zzz-nothing' }, admin)).toMatchObject({ total: 0 });
  });

  it('removes a facility review and recalculates the facility’s rating without it', async () => {
    const review = (await adminService.listReviews({ kind: 'facility', pageSize: 500 }, admin)).data[0];
    const facility = groundService.getSnapshot().find((g) => g.name === review.subjectName) as { id: string; rating: number; reviewsCount: number };
    const before = { rating: facility.rating, count: facility.reviewsCount };

    await adminService.removeReview(admin, review);
    const after = groundService.getSnapshot().find((g) => g.id === facility.id) as { rating: number; reviewsCount: number };
    expect(after.reviewsCount).toBe(before.count - 1);
    expect(after.rating).toBeCloseTo((before.rating * before.count - review.rating) / (before.count - 1), 2); // the average without that review
    expect((await adminService.listReviews({ kind: 'facility', pageSize: 500 }, admin)).data.map((r) => r.id)).not.toContain(review.id);
    await expect(adminService.removeReview(admin, review)).rejects.toMatchObject({ statusCode: 404 });
    expect(reviewService.listAll().some((r) => r.id === review.id)).toBe(false);
  });

  it('removes a player review, and that player’s reliability reflects it', async () => {
    const review = (await adminService.listReviews({ kind: 'player', pageSize: 500 }, admin)).data[0];
    const subject = profileService.listAllReviews().find((r) => r.id === review.id)?.playerId as string;
    const before = (await profileService.getReliabilityScores([subject]))[subject];
    await adminService.removeReview(admin, review);
    const after = (await profileService.getReliabilityScores([subject]))[subject];
    expect(after.reviewsCount).toBe(before.reviewsCount - 1);
  });
});
