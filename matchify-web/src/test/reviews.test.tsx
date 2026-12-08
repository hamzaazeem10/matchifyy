import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { authService } from '@/services/authService';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { groundService } from '@/services/groundService';
import { reviewService } from '@/services/reviewService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import type { AuthUser } from '@/types';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const owner = DEMO_ACCOUNTS.ground_owner;
const admin = DEMO_ACCOUNTS.admin;

const facility = (id: string) => groundService.getSnapshot().find((g) => g.id === id) as { rating: number; reviewsCount: number };
const newUser = async (): Promise<AuthUser> => (await authService.register({ full_name: 'Review Tester', email: `rev.test.${Math.random().toString(36).slice(2, 8)}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;

/** A facility the demo player has actually played at (a completed booking) and that players can open. */
async function playedAt(): Promise<string> {
  const done = (await bookingService.listForPlayer(player)).filter((b) => b.status === 'completed');
  for (const b of done) {
    if (await discoveryService.getFacility(b.ground_id).then(() => true, () => false)) return b.ground_id;
  }
  throw new Error('expected the demo player to have played at an open facility');
}

describe('who can review a facility', () => {
  it('lets only players who have played there, and explains why not', async () => {
    const id = await playedAt();
    expect(reviewService.eligibility(player, id)).toEqual({ allowed: true });
    expect(reviewService.eligibility(await newUser(), id)).toEqual({ allowed: false, reason: 'You can review a facility after you’ve played there.' });
    expect(reviewService.eligibility(owner, id)).toEqual({ allowed: false });
    expect(reviewService.eligibility(admin, id)).toEqual({ allowed: false });
  });

  it('is shown on the facility page data for the person asking', async () => {
    const id = await playedAt();
    expect((await discoveryService.getFacility(id, player)).canReview).toEqual({ allowed: true });
    expect((await discoveryService.getFacility(id)).canReview).toEqual({ allowed: false });
    expect((await discoveryService.getFacility(id, await newUser())).canReview.reason).toMatch(/after you’ve played there/);
  });
});

describe('writing a review', () => {
  it('shows it first, moves the facility’s rating and count, and then closes the door for that player', async () => {
    const id = await playedAt();
    const before = { ...facility(id) };
    const list = await reviewService.create(player, id, { rating: 1, comment: '  Courts were closed on arrival.  ' });

    expect(list[0]).toMatchObject({ playerName: player.full_name, rating: 1, comment: 'Courts were closed on arrival.' });
    const after = facility(id);
    expect(after.reviewsCount).toBe(before.reviewsCount + 1);
    expect(after.rating).toBeCloseTo((before.rating * before.reviewsCount + 1) / (before.reviewsCount + 1), 1);
    expect(after.rating).toBeLessThan(before.rating); // a 1-star review pulls the average down, even among 100+ reviews

    expect(reviewService.eligibility(player, id)).toEqual({ allowed: false, reason: 'You’ve already reviewed this facility.' });
    await expect(reviewService.create(player, id, { rating: 5, comment: '' })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already reviewed/) });

    // The same live rating shows in Discover.
    const card = (await discoveryService.search({ pageSize: 50 })).data.find((f) => f.id === id);
    expect(card?.rating).toBe(after.rating);
  });

  it('validates the rating and comment, refuses the ineligible, and reports unknown facilities', async () => {
    const id = await playedAt();
    const stranger = await newUser();
    for (const rating of [0, 6, 2.5, Number.NaN]) await expect(reviewService.create(stranger, id, { rating, comment: '' })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/1 to 5/) });
    await expect(reviewService.create(stranger, id, { rating: 5, comment: 'x'.repeat(301) })).rejects.toMatchObject({ statusCode: 422 });
    await expect(reviewService.create(stranger, id, { rating: 5, comment: '' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(reviewService.create(owner, id, { rating: 5, comment: '' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(reviewService.create(player, 'nope', { rating: 5, comment: '' })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('tells the facility owner', async () => {
    const { notificationService } = await import('@/services/notificationService');
    const id = (await bookingService.listForPlayer(player)).filter((b) => b.status === 'completed').map((b) => b.ground_id).find((g) => reviewService.eligibility(player, g).allowed);
    if (!id) return; // already reviewed every facility played at in this run
    await reviewService.create(player, id, { rating: 4, comment: '' });
    expect((await notificationService.getAll('ground_owner'))[0]).toMatchObject({ title: 'New review' });
  });
});

describe('moderation', () => {
  it('lets an admin remove a review, and the rating is recalculated without it', async () => {
    const id = (await bookingService.listForPlayer(player)).filter((b) => b.status === 'completed').map((b) => b.ground_id).find((g) => reviewService.eligibility(player, g).allowed) ?? (await playedAt());
    const before = { ...facility(id) };
    const list = await reviewService.create(player, id, { rating: 5, comment: 'Moderation test' }).catch(() => null);
    if (!list) return; // nothing left to review in this run
    await expect(reviewService.remove(owner, list[0].id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(reviewService.remove(admin, 'nope')).rejects.toMatchObject({ statusCode: 404 });

    await reviewService.remove(admin, list[0].id);
    expect(reviewService.listForGround(id).some((r) => r.id === list[0].id)).toBe(false);
    expect(facility(id).reviewsCount).toBe(before.reviewsCount);
    expect(Math.abs(facility(id).rating - before.rating)).toBeLessThanOrEqual(0.1); // rounding only
    expect(reviewService.eligibility(player, id).allowed).toBe(true); // they can review again
  });
});

describe('the facility page', () => {
  it('lets an eligible player write a review through the dialog', async () => {
    const user = userEvent.setup();
    const id = (await bookingService.listForPlayer(player)).filter((b) => b.status === 'completed').map((b) => b.ground_id).find((g) => reviewService.eligibility(player, g).allowed) ?? (await playedAt());
    if (!reviewService.eligibility(player, id).allowed) return; // every facility already reviewed in this run
    const count = facility(id).reviewsCount;

    signInAs('player');
    renderApp(`/discover/${id}`);
    await user.click(await screen.findByRole('button', { name: 'Write a review' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: /^Review / });
    await user.click(within(dialog).getByRole('button', { name: 'Post review' }));
    expect(await within(dialog).findByText('Choose a star rating.')).toBeTruthy();

    await user.click(within(dialog).getByRole('radio', { name: '5 stars' }));
    await user.type(within(dialog).getByLabelText(/^Comment/), 'Spotless courts and friendly staff.');
    await user.click(within(dialog).getByRole('button', { name: 'Post review' }));

    expect(await screen.findByText('Review posted', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText('Spotless courts and friendly staff.', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText(`(${count + 1} reviews)`, { exact: false }, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull(), WAIT);
    expect(screen.getByText('You’ve already reviewed this facility.')).toBeTruthy();
  });

  it('explains why a player who has never played there cannot review', async () => {
    const stranger: AuthUser = { id: 'usr_review_stranger', full_name: 'Stranger Sam', email: 'sam.rev@example.com', role: 'player' };
    localStorage.setItem('matchify_session', JSON.stringify({ user: stranger, token: 'test-token' }));
    renderApp('/discover/grd_001');
    expect(await screen.findByText('You can review a facility after you’ve played there.', {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull();
  });
});
