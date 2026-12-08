import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { authService } from '@/services/authService';
import { matchService } from '@/services/matchService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser } from '@/types';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const captain = DEMO_ACCOUNTS.team_captain;

let counter = 0;
async function freshBooking(who: AuthUser = player, daysAhead = 3) {
  const date = addDaysISO(todayISO(), daysAhead);
  const slot = (await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots)[0];
  expect(slot).toBeTruthy();
  return (await bookingService.createBooking(who, { slotId: slot.id, method: 'cash', idempotencyKey: `match-page-${++counter}` })).booking;
}
async function newMatch(maxPlayers = 4, who: AuthUser = player) {
  const booking = await freshBooking(who);
  const match = await matchService.create(who, { bookingId: booking.id, title: `Test game ${counter}`, skillLevel: 'Intermediate', maxPlayers, description: 'Friendly game' });
  return { booking, match };
}

async function openMatches(role: 'player' | 'team_captain' = 'player', path = '/matches') {
  signInAs(role);
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Matches', level: 1 }, WAIT)).toBeTruthy();
}
async function openMatch(id: string, role: 'player' | 'team_captain' = 'player') {
  signInAs(role);
  renderApp(`/matches/${id}`);
  await screen.findByRole('link', { name: /All matches/ }, WAIT);
}
const cards = () => screen.queryAllByRole('link', { name: /, .*\d{1,2}:\d{2} (AM|PM) –/ });

describe('Find a match', () => {
  it('lists upcoming matches that need players, with progress, and none of the player’s own', async () => {
    await openMatches();
    expect((await screen.findAllByRole('progressbar', { name: 'Players joined' }, WAIT)).length).toBeGreaterThan(1);
    expect(screen.getByText(/matches? found/)).toBeTruthy();
    expect(screen.queryByText('You’re organising')).toBeNull();
    expect(screen.getAllByText(/players? needed/).length).toBeGreaterThan(0);
    expect((screen.getByRole('switch', { name: 'Only with spots' }) as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
  });

  it('filters by sport and skill, and offers a way back from an empty result', async () => {
    const user = userEvent.setup();
    await openMatches();
    await screen.findAllByRole('progressbar', { name: 'Players joined' }, WAIT);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by sport' }), 'Padel');
    // Pages are capped at 9, so compare content rather than counts: every card shown must now be a Padel match.
    await waitFor(() => {
      expect(cards().length).toBeGreaterThan(0);
      cards().forEach((c) => expect(within(c).queryByText('Padel')).toBeTruthy());
    }, WAIT);

    await user.type(screen.getByRole('searchbox', { name: 'Search matches' }), 'zzz-nothing');
    expect(await screen.findByText('No matches found', {}, WAIT)).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    await waitFor(() => expect(cards().length).toBeGreaterThan(1), WAIT);
  });

  it('can include full matches when "Only with spots" is switched off', async () => {
    const user = userEvent.setup();
    // Compare totals with the service. (Which matches land on page 1 depends on the time of day, so don't look for a "Full" card.)
    const totals = async (onlyWithSpots: boolean) => (await matchService.list({ scope: 'find', onlyWithSpots, pageSize: 1 }, player)).total;
    const [withSpots, everything] = [await totals(true), await totals(false)];
    expect(everything).toBeGreaterThan(withSpots); // the seed has full matches

    await openMatches();
    expect(await screen.findByText(new RegExp(`^${withSpots} matches found`), {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('switch', { name: 'Only with spots' }));
    expect(await screen.findByText(new RegExp(`^${everything} matches found`), {}, WAIT)).toBeTruthy();
  });
});

describe('My matches and My requests', () => {
  it('shows matches the player organises, with how many requests are waiting', async () => {
    const user = userEvent.setup();
    const { match } = await newMatch();
    await matchService.requestToJoin(captain, match.id);
    await openMatches();
    await user.click(screen.getByRole('tab', { name: 'My matches' }));
    const card = await screen.findByRole('link', { name: new RegExp(match.title) }, WAIT);
    expect(within(card).getByText('You’re organising')).toBeTruthy();
    expect(within(card).getByText('1 request')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Upcoming matches' })).toBeTruthy();
  });

  it('shows the player’s join requests and lets them withdraw a pending one after confirming', async () => {
    const user = userEvent.setup();
    await openMatches();
    await user.click(screen.getByRole('tab', { name: 'My requests' }));
    const row = (await screen.findAllByLabelText(/^Request for /, {}, WAIT)).find((r) => within(r).queryByText('Pending'));
    expect(row, 'the demo player has a pending request').toBeTruthy();
    const label = (row as HTMLElement).getAttribute('aria-label');

    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Withdraw' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw your request?' });
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByText('Request withdrawn', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(label as string)).toBeNull(), WAIT);
  });
});

describe('Creating a match', () => {
  it('opens one of the player’s bookings to others, with sensible defaults', async () => {
    const user = userEvent.setup();
    const booking = await freshBooking();
    await openMatches();
    await user.click(screen.getByRole('button', { name: 'Create match' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a match' });
    await user.selectOptions(await within(dialog).findByLabelText(/^Booking/, {}, WAIT), booking.id);
    expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toMatch(new RegExp(`${booking.sportName} at ${booking.facilityName}`));
    expect(Number((within(dialog).getByLabelText(/^Total players/) as HTMLInputElement).value)).toBeGreaterThanOrEqual(2);

    await user.click(within(dialog).getByRole('button', { name: 'Create match' }));
    expect(await screen.findByRole('heading', { level: 1, name: new RegExp(booking.sportName) }, WAIT)).toBeTruthy();
    expect(screen.getByText('You’re organising this match.')).toBeTruthy();
    expect(screen.getByText('Organiser')).toBeTruthy();
  });

  it('validates before sending anything', async () => {
    const user = userEvent.setup();
    await freshBooking();
    await openMatches();
    await user.click(screen.getByRole('button', { name: 'Create match' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a match' });
    await within(dialog).findByLabelText(/^Booking/, {}, WAIT);
    await user.click(within(dialog).getByRole('button', { name: 'Create match' }));
    expect(await within(dialog).findByText('Choose which booking this match is for.')).toBeTruthy();
    expect(within(dialog).getByText(/Give the match a title/)).toBeTruthy();
    expect(within(dialog).getByText('Enter how many players in total.')).toBeTruthy();
  });

  it('points a player with no bookings to Discover', async () => {
    const user = userEvent.setup();
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: 'usr_nobody', full_name: 'Sara Qureshi', email: 'sara@example.com', role: 'player' }, token: 't' }));
    renderApp('/matches');
    await user.click(await screen.findByRole('button', { name: 'Create match' }, WAIT));
    expect(await screen.findByText('No bookings to host a match on', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find a court' }).getAttribute('href')).toBe('/discover');
  });

  it('is offered from My bookings, and swaps to "View match" once one exists', async () => {
    const user = userEvent.setup();
    const booking = await freshBooking();
    signInAs('player');
    renderApp('/my-bookings');
    const card = await screen.findByLabelText(`Booking ${booking.reference}`, {}, WAIT);
    await user.click(within(card).getByRole('button', { name: 'Create match' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a match' });
    await waitFor(() => expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).not.toBe(''), WAIT); // booking preselected
    await user.click(within(dialog).getByRole('button', { name: 'Create match' }));
    expect(await screen.findByText('You’re organising this match.', {}, WAIT)).toBeTruthy();
  });
});

describe('Asking to join', () => {
  it('sends a request, shows it as waiting, and lets the player withdraw it', async () => {
    const user = userEvent.setup();
    const { match } = await newMatch();
    await openMatch(match.id, 'team_captain');
    await user.click(await screen.findByRole('button', { name: 'Request to join' }, WAIT));
    expect(await screen.findByText('Request sent', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText(/Your request is waiting for Ahmed Khan/, {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Withdraw your request?' })).getByRole('button', { name: 'Withdraw request' }));
    expect(await screen.findByRole('button', { name: 'Request to join' }, WAIT)).toBeTruthy();
  });

  it('cannot join a full match', async () => {
    const full = (await matchService.list({ scope: 'find', onlyWithSpots: false, pageSize: 1000 }, captain)).data.find((m) => m.spotsLeft === 0);
    expect(full).toBeTruthy();
    await openMatch((full as { id: string }).id, 'team_captain');
    const button = await screen.findByRole('button', { name: 'Match is full' }, WAIT);
    expect(button.hasAttribute('disabled')).toBe(true);
  });
});

describe('The organiser’s side', () => {
  it('sees requests, accepts one, and the player is added', async () => {
    const user = userEvent.setup();
    const { match } = await newMatch(4);
    await matchService.requestToJoin(captain, match.id);
    await openMatch(match.id);
    expect(await screen.findByRole('heading', { name: 'Join requests' }, WAIT)).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Accept Usman Malik' }, WAIT));
    expect(await screen.findByText('Usman Malik is in', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('2 of 4 spots filled')).toBeTruthy(), WAIT);
    expect(screen.getByText('Answered')).toBeTruthy();
  });

  it('declines only after confirming, and says what will happen', async () => {
    const user = userEvent.setup();
    const { match } = await newMatch(4);
    await matchService.requestToJoin(captain, match.id);
    await openMatch(match.id);
    await user.click(await screen.findByRole('button', { name: 'Decline Usman Malik' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Decline this request?' });
    expect(within(dialog).getByText(/won’t be able to ask again/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Decline request' }));
    expect(await screen.findByText('Request declined', {}, WAIT)).toBeTruthy();
    expect(await screen.findByText('Declined')).toBeTruthy();
  });

  it('cannot accept once the match is full, and explains', async () => {
    // A registered user, so the app can look up their name (a made-up id would just show as "Player").
    const second = (await authService.register({ full_name: 'Extra Player', email: 'extra.page@example.com', phone: '0300 1234567', password: 'Matchify2026!', role: 'player' })).user;
    const { match } = await newMatch(2);
    await matchService.requestToJoin(captain, match.id);
    await matchService.requestToJoin(second, match.id);
    const ids = (await matchService.getById(match.id, player)).requests;
    await matchService.respond(player, ids.find((r) => r.playerId === captain.id)?.id as string, 'accepted');
    await openMatch(match.id);
    expect(await screen.findByText(/The match is full\. You can still decline/, {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept Extra Player' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Decline Extra Player' }).hasAttribute('disabled')).toBe(false);
  });

  it('cancels the match after confirming, keeping the court booking', async () => {
    const user = userEvent.setup();
    const { match, booking } = await newMatch(4);
    await openMatch(match.id);
    await user.click(await screen.findByRole('button', { name: 'Cancel match' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this match?' });
    expect(within(dialog).getByText(/court booking stays/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel match' }));
    expect((await screen.findAllByText(/The organizer cancelled this match/, {}, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Cancel match' })).toBeNull();
    expect((await bookingService.getById(booking.id)).status).not.toBe('cancelled');
  });
});

describe('Being in a match', () => {
  it('lets a player leave after confirming', async () => {
    const user = userEvent.setup();
    const { match } = await newMatch(4);
    await matchService.requestToJoin(captain, match.id);
    await matchService.respond(player, (await matchService.getById(match.id, player)).requests[0].id, 'accepted');
    await openMatch(match.id, 'team_captain');
    expect(await screen.findByText('You’re in this match.', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Leave match' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Leave this match?' })).getByRole('button', { name: 'Leave match' }));
    expect(await screen.findByText('You left the match', {}, WAIT)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Request to join' }, WAIT)).toBeTruthy();
  });

  it('shows a match as cancelled, with no actions, when its court booking was cancelled', async () => {
    const { match, booking } = await newMatch(4);
    await bookingService.cancel(booking.id);
    await openMatch(match.id, 'team_captain');
    expect((await screen.findByRole('status', {}, WAIT)).textContent).toMatch(/court booking was cancelled/);
    expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
  });
});

describe('Access and navigation', () => {
  it('says clearly when a match does not exist', async () => {
    signInAs('player');
    renderApp('/matches/not-a-match');
    expect(await screen.findByText('Match not found', {}, WAIT)).toBeTruthy();
  });

  it('gives players a Matches link, and keeps facility owners out', async () => {
    signInAs('player');
    renderApp('/dashboard');
    expect(within(await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT)).getByRole('link', { name: 'Matches' })).toBeTruthy();
  });

  it('blocks a facility owner from matches', async () => {
    signInAs('ground_owner');
    renderApp('/matches');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});
