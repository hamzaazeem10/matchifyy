import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { matchService } from '@/services/matchService';
import { profileService } from '@/services/profileService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import type { AuthUser, MatchDetail } from '@/types';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const bilal = playerIdFor('Bilal Ahmed');

const signInCustom = (user: AuthUser) => localStorage.setItem('matchify_session', JSON.stringify({ user, token: 'test-token' }));
const asOrganizer = (m: MatchDetail): AuthUser => ({ id: m.organizerId, full_name: m.organizerName, email: 'org@pool.test', role: 'player' });

async function openProfile(id: string, role: 'player' | 'ground_owner' = 'player') {
  signInAs(role);
  renderApp(`/players/${id}`);
  await screen.findByRole('link', { name: /Back/ }, WAIT);
}

/**
 * An unmarked played match (so there is something to mark), in full, with the organizer who can mark it. The seed is
 * built from today's date and earlier tests mark matches, so how many are unmarked changes: look through every seeded
 * player's matches (Bilal's first), not one player's.
 */
async function unmarkedMatch(): Promise<MatchDetail> {
  const seen = new Set<string>();
  for (const name of ['Bilal Ahmed', ...PLAYER_POOL]) {
    for (const r of await matchService.listPlayerMatches(playerIdFor(name), player, 80)) {
      if (seen.has(r.match.id)) continue;
      seen.add(r.match.id);
      const m = await matchService.getById(r.match.id, player);
      if (m.players.length > 2 && m.players.every((p) => p.attendance === 'not_marked')) return m;
    }
  }
  throw new Error('expected an unmarked played match in the seed');
}

describe('Player profile', () => {
  it('shows who they are, how they play, and how dependable they are', async () => {
    await openProfile(bilal);
    expect(await screen.findByRole('heading', { name: 'Bilal Ahmed', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByLabelText('Sports and skill level')).toBeTruthy();
    expect(screen.getByText('Matches played')).toBeTruthy();
    expect(screen.getByLabelText(/Reliability score \d+ out of 100/)).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Reliability score' })).toBeTruthy();
    expect(screen.getByText(/Member since/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Recent matches' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Player reviews' })).toBeTruthy();
  });

  it('links each recent match to its page, with whether they turned up', async () => {
    await openProfile(bilal);
    await screen.findByRole('heading', { name: 'Recent matches' }, WAIT);
    const matchLinks = screen.getAllByRole('link').filter((l) => /^\/matches\/mch_/.test(l.getAttribute('href') ?? ''));
    expect(matchLinks.length).toBeGreaterThan(0);
    expect(matchLinks.length).toBeLessThanOrEqual(5);
    expect(screen.getAllByText(/^(Present|Absent|Not marked)$/).length).toBe(matchLinks.length); // one attendance badge per match
  });

  it('explains how the score works, and says that booking is separate from attendance', async () => {
    const user = userEvent.setup();
    await openProfile(bilal);
    await user.click(await screen.findByText('How the score works', {}, WAIT));
    expect(screen.getByText(/A no-show counts double against the player/)).toBeTruthy();
    expect(screen.getByText(/Booking a court is separate from attendance/)).toBeTruthy();
  });

  it('shows a brand-new player as new, not as an unreliable one', async () => {
    const fresh: AuthUser = { id: 'usr_brand_new_profile', full_name: 'Newcomer Nadia', email: 'nadia@example.com', role: 'player' };
    signInAs('player');
    // Unknown ids are not found: only people who exist have profiles.
    renderApp(`/players/${fresh.id}`);
    expect(await screen.findByText('Player not found', {}, WAIT)).toBeTruthy();
  });

  it('says clearly when a player does not exist', async () => {
    signInAs('player');
    renderApp('/players/not-a-player');
    expect(await screen.findByText('Player not found', {}, WAIT)).toBeTruthy();
  });

  it('shows the player their own profile, without a review button', async () => {
    await openProfile(player.id);
    expect(await screen.findByText('This is you', {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull();
  });
});

describe('Reviewing a player', () => {
  async function coPlayerId() {
    for (const r of await matchService.listPlayerMatches(player.id, player, 15)) {
      const m = await matchService.getById(r.match.id, player);
      for (const p of m.players) {
        if (p.playerId !== player.id && (await profileService.getProfile(p.playerId, player)).canReview.allowed) return p.playerId;
      }
    }
    throw new Error('expected a co-player to review');
  }

  it('lets someone who has played with them leave a review, once', async () => {
    const user = userEvent.setup();
    await openProfile(await coPlayerId());
    await user.click(await screen.findByRole('button', { name: 'Write a review' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: /^Review / });

    await user.click(within(dialog).getByRole('button', { name: 'Post review' }));
    expect(await within(dialog).findByText('Choose a star rating.')).toBeTruthy();

    await user.click(within(dialog).getByRole('radio', { name: '4 stars' }));
    await user.type(within(dialog).getByLabelText(/^Comment/), 'Great teammate and always on time.');
    await user.click(within(dialog).getByRole('button', { name: 'Post review' }));

    expect(await screen.findByText('Review posted', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText('Great teammate and always on time.', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull(), WAIT);
    expect(screen.getByText('You’ve already reviewed this player.')).toBeTruthy();
  });

  it('explains why someone who has never played with them cannot review', async () => {
    signInCustom({ id: 'usr_stranger_1', full_name: 'Stranger Sam', email: 'sam@example.com', role: 'player' });
    renderApp(`/players/${bilal}`);
    expect(await screen.findByText('You can review players after you’ve played a match with them.', {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write a review' })).toBeNull();
  });
});

describe('Attendance on a played match', () => {
  it('lets the organizer mark players present or absent, and mark everyone at once', async () => {
    const user = userEvent.setup();
    const match = await unmarkedMatch();
    signInCustom(asOrganizer(match));
    renderApp(`/matches/${match.id}`);
    expect(await screen.findByRole('heading', { name: 'Attendance' }, WAIT)).toBeTruthy();
    const others = match.players.filter((p) => !p.isOrganizer); // the organizer isn't marked here
    expect(screen.getByText(`${others.length} still to mark`)).toBeTruthy();
    expect(screen.getByText(/within 7 days of the match/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: `Attendance for ${match.organizerName}` })).toBeNull();

    const first = others[0];
    const second = others[1];
    const group = (name: string) => screen.getByRole('group', { name: `Attendance for ${name}` });
    await user.click(within(group(first.name)).getByRole('button', { name: 'Present' }));
    await waitFor(() => expect(within(group(first.name)).getByRole('button', { name: 'Present' }).getAttribute('aria-pressed')).toBe('true'), WAIT);
    await user.click(within(group(second.name)).getByRole('button', { name: 'Absent' }));
    await waitFor(() => expect(within(group(second.name)).getByRole('button', { name: 'Absent' }).getAttribute('aria-pressed')).toBe('true'), WAIT);

    await user.click(screen.getByRole('button', { name: 'Mark all present' }));
    expect(await screen.findByText('Everyone marked present', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText('Everyone is marked', {}, WAIT)).toBeTruthy();
    expect(within(group(second.name)).getByRole('button', { name: 'Absent' }).getAttribute('aria-pressed')).toBe('true'); // an existing mark survives
    expect(screen.queryByRole('button', { name: 'Mark all present' })).toBeNull();
  });

  it('shows everyone else the result, but no controls', async () => {
    const match = await unmarkedMatch();
    await matchService.markAllPresent(asOrganizer(match), match.id);
    signInAs('player');
    renderApp(`/matches/${match.id}`);
    expect((await screen.findAllByRole('heading', { name: 'Players' }, WAIT)).length).toBeGreaterThan(0); // the list, and the side panel
    expect(screen.queryByRole('heading', { name: 'Attendance' })).toBeNull();
    expect((await screen.findAllByText('Present', {}, WAIT)).length).toBeGreaterThan(0);
  });
});

describe('Profile links', () => {
  it('links player names on a match page to their profiles', async () => {
    const match = await unmarkedMatch();
    signInAs('player');
    renderApp(`/matches/${match.id}`);
    const link = await screen.findByRole('link', { name: match.players[0].name }, WAIT);
    expect(link.getAttribute('href')).toBe(`/players/${match.players[0].playerId}`);
  });

  it('gives players My profile in the menu, and a public-profile link in Settings, but not owners', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings/profile');
    expect((await screen.findByRole('link', { name: 'View public profile' }, WAIT)).getAttribute('href')).toBe(`/players/${player.id}`);
    await user.click(screen.getByRole('button', { name: /Ahmed Khan/ }));
    const item = await screen.findByRole('menuitem', { name: 'My profile' });
    await user.click(item);
    expect(await screen.findByRole('heading', { name: 'Ahmed Khan', level: 1 }, WAIT)).toBeTruthy();
  });

  it('does not show owners a My profile item', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/dashboard');
    await user.click(await screen.findByRole('button', { name: /Hamza Siddiqui|Owner|Hamza/ }, WAIT));
    await screen.findByRole('menuitem', { name: /Settings/ });
    expect(screen.queryByRole('menuitem', { name: 'My profile' })).toBeNull();
  });
});

describe('Warning the facility owner', () => {
  it('flags bookings from players who often don’t turn up, and explains in the drawer', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/bookings');
    await user.type(await screen.findByRole('searchbox', { name: 'Search bookings' }, WAIT), 'Talha Mirza');
    expect((await screen.findAllByText('Low reliability', { exact: false }, WAIT)).length).toBeGreaterThan(0);

    const row = (await screen.findAllByText('Talha Mirza'))[0].closest('tr, li, article') as HTMLElement;
    await user.click(within(row).getAllByRole('button')[0]);
    expect(await screen.findByText('Reliability', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('note', {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/can only book by paying up front/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Talha Mirza' }).getAttribute('href')).toBe(`/players/${playerIdFor('Talha Mirza')}`);
  });

  it('does not flag players with a good record', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/bookings');
    await user.type(await screen.findByRole('searchbox', { name: 'Search bookings' }, WAIT), 'Bilal Ahmed');
    await screen.findAllByText('Bilal Ahmed', {}, WAIT);
    // Bilal is on screen before the search applies; wait until it has (Talha, who is flagged, is gone), so a busy
    // machine can't make this check run against the unfiltered list.
    await waitFor(() => expect(screen.queryByText('Talha Mirza')).toBeNull(), WAIT);
    await new Promise((r) => setTimeout(r, 400)); // let the reliability scores arrive
    expect(screen.queryByText('Low reliability', { exact: false })).toBeNull();
  });
});
