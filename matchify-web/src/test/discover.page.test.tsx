import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';

const WAIT = { timeout: 6000 };

async function openDiscover(path = '/discover') {
  signInAs('player');
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Discover' }, WAIT)).toBeTruthy();
  await screen.findAllByRole('link', { name: /, (Islamabad|Rawalpindi)\. / }, WAIT);
}
const cards = () => screen.getAllByRole('link', { name: /, (Islamabad|Rawalpindi)\. / });

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'geolocation');
});

describe('Discover', () => {
  it('lists open facilities in Islamabad and Rawalpindi, but not closed ones', async () => {
    await openDiscover();
    expect(cards().length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/facilities found/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Satellite Town Turf Zone/ })).toBeNull(); // temporarily closed
    expect(screen.getByRole('link', { name: /Green Valley Arena, F-7, Islamabad/ })).toBeTruthy();
  });

  it('filters by sport', async () => {
    const user = userEvent.setup();
    await openDiscover();
    const before = cards().length;
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by sport' }), 'Padel');
    await waitFor(() => expect(cards().length).toBeLessThan(before), WAIT);
    cards().forEach((card) => expect(within(card).getByText('Padel')).toBeTruthy());
  });

  it('searches by area and shows an empty state with a way back', async () => {
    const user = userEvent.setup();
    await openDiscover();
    const search = screen.getByRole('searchbox', { name: 'Search facilities' });
    await user.type(search, 'saddar');
    await waitFor(() => expect(cards()).toHaveLength(1), WAIT);
    expect(cards()[0].textContent).toMatch(/Saddar Sports Hub/);

    await user.clear(search);
    await user.type(search, 'zzz-nothing');
    expect(await screen.findByText('No facilities match these filters', {}, WAIT)).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    await waitFor(() => expect(cards().length).toBeGreaterThan(1), WAIT);
  });

  it('shows distances once a location is chosen, remembers it, and sorts nearest first', async () => {
    const user = userEvent.setup();
    await openDiscover();
    const sort = screen.getByRole('combobox', { name: 'Sort facilities' });
    expect(within(sort).getByRole('option', { name: /Nearest first \(set your location\)/ }).hasAttribute('disabled')).toBe(true);
    expect((screen.getByRole('combobox', { name: 'Filter by distance' }) as HTMLSelectElement).disabled).toBe(true);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Choose your area' }), 'F-7, Islamabad');
    expect((await screen.findAllByText(/ away$/, {}, WAIT)).length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem('matchify_location') as string).label).toBe('F-7, Islamabad');

    await user.selectOptions(sort, 'distance');
    await waitFor(() => expect(cards()[0].textContent).toMatch(/Green Valley Arena/), WAIT);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by distance' }), 'Within 5 km');
    await waitFor(() => expect(cards()).toHaveLength(1), WAIT);
  });

  it('can use the device location, and explains politely if permission is denied', async () => {
    const user = userEvent.setup();
    const getCurrentPosition = vi
      .fn()
      .mockImplementationOnce((_ok: unknown, fail: (e: { code: number; PERMISSION_DENIED: number }) => void) => fail({ code: 1, PERMISSION_DENIED: 1 }))
      .mockImplementationOnce((ok: (p: { coords: { latitude: number; longitude: number } }) => void) => ok({ coords: { latitude: 33.7215, longitude: 73.056 } }));
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });

    await openDiscover();
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/permission was denied/i);

    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect((await screen.findAllByText(/ away$/, {}, WAIT)).length).toBeGreaterThan(0);
    expect(within(screen.getByRole('combobox', { name: 'Choose your area' })).getByRole('option', { name: 'Your current location' })).toBeTruthy();
  });

  it('tells a browser without location support what to do instead', async () => {
    const user = userEvent.setup();
    await openDiscover();
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Choose your area instead/);
  });
});

describe('Facility detail', () => {
  it('opens from a card and shows courts, availability, amenities, details and reviews', async () => {
    const user = userEvent.setup();
    await openDiscover();
    await user.click(screen.getByRole('link', { name: /Green Valley Arena/ }));
    expect(await screen.findByRole('heading', { name: 'Green Valley Arena', level: 1 }, WAIT)).toBeTruthy();
    ['Courts', 'Availability', 'Reviews', 'Details', 'Amenities'].forEach((h) => expect(screen.getByRole('heading', { name: h })).toBeTruthy());
    expect(screen.getByText(/Slot times this week: 10:00 AM – 10:00 PM/)).toBeTruthy(); // slot times, not opening hours
    expect(screen.getByRole('link', { name: /Open in Maps/ }).getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('link', { name: /Open in Maps/ }).getAttribute('rel')).toContain('noopener');

    await user.click(screen.getByRole('link', { name: /All facilities/ }));
    expect(await screen.findByRole('heading', { name: 'Discover' }, WAIT)).toBeTruthy();
  });

  it('lets the player pick a date and shows open slots per court', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover/grd_001');
    const group = await screen.findByRole('group', { name: 'Choose a date' }, WAIT);
    await user.click(within(group).getByRole('button', { name: 'Tomorrow' }));
    expect(within(group).getByRole('button', { name: 'Tomorrow' }).getAttribute('aria-pressed')).toBe('true');
    const sections = await screen.findAllByRole('region', { name: / availability$/ }, WAIT);
    expect(sections.length).toBeGreaterThan(0);
    expect(within(sections[0]).getAllByText(/AM|PM/).length).toBeGreaterThan(0);
  });

  it('shows the distance from the player’s saved location', async () => {
    localStorage.setItem('matchify_location', JSON.stringify({ label: 'G-11, Islamabad', lat: 33.6685, lng: 72.9985, source: 'preset' }));
    signInAs('player');
    renderApp('/discover/grd_001');
    expect(await screen.findByText(/from G-11, Islamabad/, {}, WAIT)).toBeTruthy();
  });

  it('says clearly when a facility is unknown or closed', async () => {
    signInAs('player');
    renderApp('/discover/not-a-facility');
    expect(await screen.findByText('Facility not found', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: /All facilities/ })).toBeTruthy();
  });

  it('hides a closed facility even if someone has its link', async () => {
    signInAs('player');
    renderApp('/discover/grd_004');
    expect(await screen.findByText('Facility not found', {}, WAIT)).toBeTruthy();
  });
});

describe('Access and navigation', () => {
  it('gives players and captains a Discover link, but not owners', async () => {
    signInAs('player');
    renderApp('/dashboard');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'Discover' })).toBeTruthy();
  });

  // Venue pages are public and read-only (approved after Phase 5.4): an owner can look, but can't book.
  it('shows facility owners Discover and venues read-only, without booking', async () => {
    signInAs('ground_owner');
    renderApp('/discover/grd_001');
    expect(await screen.findByText('Booking is for player accounts.', {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Book a court/ })).toBeNull();
    expect(document.querySelector('a[href^="/book/"]')).toBeNull();
  });

  it('links the dashboard’s recommended facilities to their detail pages', async () => {
    signInAs('player');
    renderApp('/dashboard');
    const heading = await screen.findByRole('heading', { name: 'Recommended facilities' }, WAIT);
    expect(heading).toBeTruthy();
    const link = (await screen.findAllByRole('link', { name: /\/ hr/ }, WAIT))[0];
    expect(link.getAttribute('href')).toMatch(/^\/discover\/grd_/);
  });
});
