import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { searchService, SEARCH_GROUP_ORDER } from '@/services/searchService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { playerIdFor } from '@/data/bookingsData';

const WAIT = { timeout: 8000 };
const player = DEMO_ACCOUNTS.player;
const owner = DEMO_ACCOUNTS.ground_owner;
const admin = DEMO_ACCOUNTS.admin;

const groups = (results: { group: string }[]) => [...new Set(results.map((r) => r.group))];

afterEach(() => vi.restoreAllMocks());

describe('search service — by role', () => {
  it('offers only quick links to pages for a query that is too short, for each role', async () => {
    const forPlayer = await searchService.search('', player);
    expect(groups(forPlayer)).toEqual(['Pages']);
    expect(forPlayer.map((r) => r.title)).toEqual(expect.arrayContaining(['Dashboard', 'Discover', 'Matches', 'Teams', 'Tournaments', 'My bookings']));
    expect((await searchService.search('x', owner)).map((r) => r.title)).toEqual(expect.arrayContaining(['Slots', 'Payments', 'Analytics']));
    expect((await searchService.search('', admin)).map((r) => r.title)).toEqual(expect.arrayContaining(['Users', 'Facilities', 'Reviews']));
  });

  it('finds facilities, teams and tournaments for a player, each linking to its page', async () => {
    const facilities = await searchService.search('green valley', player);
    expect(facilities.find((r) => r.group === 'Facilities')).toMatchObject({ title: 'Green Valley Arena', path: '/discover/grd_001' });

    const margalla = await searchService.search('margalla', player);
    expect(margalla.find((r) => r.group === 'Teams')).toMatchObject({ title: 'Margalla Strikers FC', path: expect.stringMatching(/^\/teams\/team_/) });
    expect(margalla.find((r) => r.group === 'Tournaments')).toMatchObject({ title: 'Margalla Cricket Cup', path: expect.stringMatching(/^\/tournaments\/tour_/) });
  });

  it('finds other players but never the person searching, and never shows owner or admin areas', async () => {
    const found = await searchService.search('bilal', player);
    expect(found.find((r) => r.group === 'Players')).toMatchObject({ title: 'Bilal Ahmed', path: `/players/${playerIdFor('Bilal Ahmed')}` });
    expect((await searchService.search('ahmed khan', player)).some((r) => r.group === 'Players' && r.id === player.id)).toBe(false);

    const everything = await searchService.search('a', player); // too short, but also: no bookings/users groups ever
    expect(groups([...found, ...everything]).every((g) => !['Bookings', 'Users', 'Courts'].includes(g))).toBe(true);
  });

  it('finds an owner’s bookings by reference, and none of the player-side areas', async () => {
    const booking = (await bookingService.list({ pageSize: 1 })).data[0];
    const found = await searchService.search(booking.reference, owner);
    expect(found.find((r) => r.group === 'Bookings')).toMatchObject({ path: `/bookings/${booking.id}` });
    expect(found.find((r) => r.group === 'Bookings')?.title).toContain(booking.reference);

    const teams = await searchService.search('Margalla Strikers', owner);
    expect(groups(teams)).not.toContain('Teams');
    expect(groups(teams)).not.toContain('Players');

    const green = await searchService.search('green valley', owner);
    expect(green.find((r) => r.group === 'Facilities')).toMatchObject({ title: 'Green Valley Arena', path: '/facilities/grd_001' });
  });

  it('gives admins users and facilities, linking players to their profile', async () => {
    const found = await searchService.search('ahmed khan', admin);
    expect(found.find((r) => r.group === 'Users')).toMatchObject({ title: 'Ahmed Khan', subtitle: 'player@matchify.app', path: `/players/${player.id}` });
    expect((await searchService.search('green valley', admin)).find((r) => r.group === 'Facilities')?.path).toBe('/admin/facilities');
    expect(groups(await searchService.search('margalla', admin))).not.toContain('Matches');
  });
});

describe('search service — shape', () => {
  it('shows at most four results per group, ordered by group', async () => {
    const found = await searchService.search('ahmed', player);
    for (const g of groups(found)) expect(found.filter((r) => r.group === g).length).toBeLessThanOrEqual(4);
    const order = found.map((r) => SEARCH_GROUP_ORDER.indexOf(r.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(found.every((r) => r.path.startsWith('/'))).toBe(true);
  });

  it('returns nothing for something that does not exist', async () => {
    expect(await searchService.search('zzz-nothing', player)).toEqual([]);
  });

  it('keeps going when one source fails, instead of blanking the results', async () => {
    vi.spyOn(discoveryService, 'search').mockRejectedValue(new Error('discovery is down'));
    const found = await searchService.search('margalla', player);
    expect(groups(found)).not.toContain('Facilities'); // the failed source is simply missing
    expect(groups(found)).toEqual(expect.arrayContaining(['Teams', 'Tournaments']));
  });
});

describe('search overlay', () => {
  async function openApp(role: 'player' | 'ground_owner' | 'admin' = 'player', path = '/dashboard') {
    signInAs(role);
    renderApp(path);
    return screen.findByRole('button', { name: /^Search/ }, WAIT);
  }

  it('replaces the old dead search box with a working button', async () => {
    const user = userEvent.setup();
    await openApp();
    expect(screen.queryByRole('textbox', { name: /^Search/ })).toBeNull(); // no input that does nothing
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    expect(await within(dialog).findByText('Quick links', {}, WAIT)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: /Discover/ }).getAttribute('href')).toBe('/discover');
  });

  it('opens and closes with Ctrl+K and Escape', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Search Matchify' })).toBeTruthy();
    await user.keyboard('{Control>}k{/Control}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search Matchify' })).toBeNull());
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Search Matchify' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search Matchify' })).toBeNull());
  });

  it('searches, groups the results, and takes you to the page you pick', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), 'green valley');
    const section = await within(dialog).findByRole('region', { name: 'Facilities' }, WAIT);
    await user.click(within(section).getByRole('link', { name: /Green Valley Arena/ }));

    expect(await screen.findByRole('heading', { name: 'Green Valley Arena', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Search Matchify' })).toBeNull(); // it closes once you've chosen
  });

  it('says plainly when nothing matches', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), 'zzz-nothing');
    expect(await within(dialog).findByText(/Nothing found for/, {}, WAIT)).toBeTruthy();
  });

  it('never leaves the previous results on screen while a new search is pending', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    expect(await within(dialog).findByRole('heading', { name: 'Quick links' }, WAIT)).toBeTruthy();
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), 'margalla');
    // Straight after typing (before the debounce): no quick links and no links at all, only "Searching…".
    expect(within(dialog).queryByRole('heading', { name: 'Quick links' })).toBeNull();
    expect(within(dialog).queryAllByRole('link')).toHaveLength(0);
    expect(await within(dialog).findByRole('heading', { name: 'Teams' }, WAIT)).toBeTruthy();
  });

  it('moves between results with the arrow keys, and back to the box', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    const box = within(dialog).getByRole('searchbox', { name: 'Search Matchify' });
    await user.type(box, 'margalla');
    await within(dialog).findAllByRole('link', {}, WAIT);
    await waitFor(() => expect(within(dialog).getAllByRole('link').length).toBeGreaterThan(1), WAIT);
    const links = () => within(dialog).getAllByRole('link');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(links()[0]);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(links()[1]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(links()[0]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(box);
  });

  it('lets an owner jump straight to a booking by its reference', async () => {
    const user = userEvent.setup();
    const booking = (await bookingService.list({ pageSize: 1 })).data[0];
    await openApp('ground_owner');
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), booking.reference);
    await user.click(await within(dialog).findByRole('link', { name: new RegExp(booking.reference) }, WAIT));
    expect(await screen.findByRole('dialog', { name: new RegExp(`^Booking ${booking.reference}`) }, WAIT)).toBeTruthy();
  });

  it('lets an admin find a user', async () => {
    const user = userEvent.setup();
    await openApp('admin');
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), 'Ahmed Khan');
    const users = await within(dialog).findByRole('region', { name: 'Users' }, WAIT);
    expect(within(users).getByText('player@matchify.app')).toBeTruthy();
  });

  it('shows an error, not a blank box, if search itself fails', async () => {
    const user = userEvent.setup();
    await openApp();
    await user.click(screen.getByRole('button', { name: /^Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search Matchify' });
    await within(dialog).findByText('Quick links', {}, WAIT);
    vi.spyOn(searchService, 'search').mockRejectedValue(new Error('down'));
    await user.type(within(dialog).getByRole('searchbox', { name: 'Search Matchify' }), 'green');
    expect((await within(dialog).findByRole('alert', {}, WAIT)).textContent).toMatch(/couldn’t search right now/);
  });
});
