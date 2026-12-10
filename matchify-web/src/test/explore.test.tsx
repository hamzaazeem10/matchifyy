// Explore facilities (Phase 2): discovered places from public map data, shown apart from Matchify's bookable venues.
// The discovered-facilities service is replaced with small fixtures in the API's shape (the backend tests cover the
// real API and dataset); registered venues come from the demo data.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { ApiRequestError } from '@/services/api';
import { discoveredService } from '@/services/discoveredService';
import { discoveryService } from '@/services/discoveryService';
import type { DiscoveredDetail, DiscoveredMapResult, DiscoveredResult, DiscoveredSummary } from '@/types';

const WAIT = { timeout: 8000 };
afterEach(() => vi.restoreAllMocks());

const summary = (over: Partial<DiscoveredSummary>): DiscoveredSummary => ({
  id: 'osm-way-1', name: 'Test Verified Ground', city: 'Islamabad', area: 'G-9', facilityType: 'cricket ground', sports: ['Cricket'],
  verification: 'verified', latitude: 33.69, longitude: 73.03, courtsCount: 0, registeredVenue: null, possibleVenue: null, ...over,
});
const ROWS = [
  summary({}),
  summary({ id: 'osm-node-2', name: 'Test Partly Verified Club', city: 'Rawalpindi', area: 'Saddar', facilityType: 'sports complex', sports: ['Badminton', 'Basketball', 'Futsal', 'Squash', 'Tennis'], verification: 'partially_verified', latitude: 33.59, longitude: 73.05, courtsCount: 3 }),
  summary({ id: 'osm-way-3', name: 'Tennis Court', area: null, facilityType: 'tennis court', sports: ['Tennis'], verification: 'unverified', latitude: 33.7, longitude: 73.06 }),
];
const result = (data: DiscoveredSummary[] = ROWS): DiscoveredResult => ({
  data, page: 1, pageSize: 12, total: data.length, totalPages: 1, attribution: 'Facility data © OpenStreetMap contributors (ODbL); Wikidata (CC0).', dataAsOf: '2026-12-10T19:36:33.930Z',
  facets: { cities: { Islamabad: 2, Rawalpindi: 1 }, verification: { verified: 1, partially_verified: 1, unverified: 1 }, sports: [{ name: 'Tennis', count: 2 }, { name: 'Cricket', count: 1 }] },
});
const detail = (over: Partial<DiscoveredDetail> = {}): DiscoveredDetail => ({
  ...summary({}),
  nameUr: null, areaSource: 'nearest-osm-place', address: null, matchifySports: ['sport_cricket'], indoor: null, surface: null, amenities: [],
  courts: [{ name: null, sports: ['Cricket'], surface: 'grass', floodlit: true }], phone: null, website: null, access: null, parent: null, contains: [],
  verificationNotes: ['area is the nearest OSM locality (300 m away)', 'confirmed by Wikidata Q1 "Test Verified Ground" (linked from the OSM record, 20 m apart)'],
  sources: [
    { source: 'OpenStreetMap', id: 'way/1', url: 'https://www.openstreetmap.org/way/1', retrievedOn: '2026-12-10', licence: 'ODbL 1.0, © OpenStreetMap contributors' },
    { source: 'Wikidata', id: 'Q1', url: 'https://www.wikidata.org/wiki/Q1', retrievedOn: '2026-12-10', licence: 'CC0 1.0 (Wikidata)' },
  ],
  discoveredOn: '2026-12-10', bookable: false, attribution: 'Facility data © OpenStreetMap contributors (ODbL); Wikidata (CC0).', ...over,
});

describe('Explore: a visitor browsing discovered places', () => {
  it('lists them in the public layout, labelled as discovered places, with no prices or booking, and the OSM attribution', async () => {
    vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    renderApp('/explore');
    expect(await screen.findByRole('heading', { name: 'Explore facilities', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/discovered places, not Matchify venues.*booking is not available or confirmed/);
    const cards = await screen.findAllByRole('link', { name: /^Test|^Tennis Court/ }, WAIT);
    expect(cards).toHaveLength(3);
    for (const c of cards) expect(within(c).getByText('Discovered place')).toBeTruthy();
    expect(within(cards[0]!).getByText('Verified')).toBeTruthy();
    expect(within(cards[1]!).getByText('Partly verified')).toBeTruthy();
    expect(within(cards[1]!).getByText('+1 more')).toBeTruthy(); // five sports: four shown
    expect(within(cards[2]!).getByText('Unverified')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/PKR|Book a court|★/);
    expect(document.querySelector('a[href^="/book/"]')).toBeNull();
    expect(screen.getByRole('link', { name: '© OpenStreetMap contributors' }).getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull(); // the visitor layout
  });

  it('city, sport, confirmation and search go to the API and stay in the address', async () => {
    const list = vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    const user = userEvent.setup();
    renderApp('/explore');
    await screen.findAllByRole('link', { name: /^Test/ }, WAIT);
    await user.click(within(screen.getByRole('group', { name: 'City' })).getByRole('button', { name: /Rawalpindi/ }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ city: 'Rawalpindi' })), WAIT);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sport' }), 'Tennis');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ city: 'Rawalpindi', sport: 'Tennis' })), WAIT);
    await user.selectOptions(screen.getByRole('combobox', { name: 'How confirmed' }), 'verified');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ verification: 'verified' })), WAIT);
    await user.type(screen.getByRole('searchbox', { name: 'Search name or area' }), 'g-9');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'g-9', city: 'Rawalpindi', sport: 'Tennis', verification: 'verified', page: 1 })), WAIT);
  });

  it('opens with the filters from a shared link', async () => {
    const list = vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    renderApp('/explore?city=Islamabad&sport=Cricket&verification=unverified&q=park');
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ city: 'Islamabad', sport: 'Cricket', verification: 'unverified', q: 'park' })), WAIT);
    expect((await screen.findByRole('searchbox', { name: 'Search name or area' }) as HTMLInputElement).value).toBe('park');
  });

  it('says when nothing matches, with a way back', async () => {
    vi.spyOn(discoveredService, 'list').mockResolvedValue(result([]));
    renderApp('/explore?city=Rawalpindi');
    expect(await screen.findByText('No places match', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeTruthy();
  });

  it('explains when the server can’t be reached, and retries', async () => {
    const list = vi.spyOn(discoveredService, 'list').mockRejectedValueOnce(new Error('down')).mockResolvedValue(result());
    const user = userEvent.setup();
    renderApp('/explore');
    expect(await screen.findByText("We couldn't load these places", {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findAllByRole('link', { name: /^Test/ }, WAIT)).toHaveLength(2);
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe('a discovered place’s own page', () => {
  it('shows only what the sources state, every source with its link, and that it can’t be booked here', async () => {
    vi.spyOn(discoveredService, 'get').mockResolvedValue(detail());
    renderApp('/explore/osm-way-1');
    expect(await screen.findByRole('heading', { name: 'Test Verified Ground', level: 1 }, WAIT)).toBeTruthy();
    expect(screen.getByText(/It is not a Matchify venue: it may not be open to the public, and booking is not available or confirmed here/)).toBeTruthy();
    const facts = document.querySelector('dl')!;
    expect(within(facts).getByText(/nearest mapped locality/)).toBeTruthy();
    expect([...facts.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['City', 'Area', 'Type', 'Sports']); // nothing unknown is listed
    for (const missing of ['Phone', 'Website', 'Address', 'Surface', 'Amenities (as tagged)', 'Indoor or outdoor', 'Access']) expect(within(facts).queryByText(missing), missing).toBeNull();
    expect(screen.getByRole('link', { name: /OpenStreetMap way\/1/ }).getAttribute('href')).toBe('https://www.openstreetmap.org/way/1');
    expect(screen.getByRole('link', { name: /Wikidata Q1/ }).getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q1');
    expect(screen.getByText(/Two independent public sources agree/)).toBeTruthy();
    expect(screen.getByText(/confirmed by Wikidata Q1/)).toBeTruthy();
    expect(screen.getByText(/Cricket court or pitch/)).toBeTruthy();
    expect(await screen.findByLabelText('Map showing Test Verified Ground', {}, WAIT)).toBeTruthy();
    expect(document.querySelector('a[href^="/book/"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/PKR|opening hours|Slot times/i);
  });

  it('shows facts that are known: phone, website, address, access, amenities', async () => {
    vi.spyOn(discoveredService, 'get').mockResolvedValue(detail({ phone: '+92 51 1234567', website: 'https://club.example', address: 'Main Road, G-9', access: 'members', amenities: ['Floodlights'], indoor: false }));
    renderApp('/explore/osm-way-1');
    expect((await screen.findByRole('link', { name: '+92 51 1234567' }, WAIT)).getAttribute('href')).toBe('tel:+92511234567');
    expect(screen.getByRole('link', { name: /club\.example/ }).getAttribute('href')).toBe('https://club.example');
    expect(screen.getByText('Members only')).toBeTruthy();
    expect(screen.getByText('Outdoor')).toBeTruthy();
    expect(screen.getByText('Floodlights')).toBeTruthy();
  });

  it('a place a person linked to a Matchify venue points to that venue; a nearby similar venue is only a “may be”', async () => {
    const get = vi.spyOn(discoveredService, 'get').mockResolvedValue(detail({ registeredVenue: { id: 'grd_001', name: 'Green Valley Arena' } }));
    const { unmount } = renderApp('/explore/osm-way-1');
    expect((await screen.findByRole('link', { name: 'View courts and times' }, WAIT)).getAttribute('href')).toBe('/discover/grd_001');
    expect(screen.getByText(/listed on Matchify as/)).toBeTruthy();
    unmount();
    get.mockResolvedValue(detail({ possibleVenue: { id: 'grd_001', name: 'Green Valley Arena', metres: 40 } }));
    renderApp('/explore/osm-way-1');
    expect(await screen.findByText(/It may be this place; that hasn’t been confirmed/, {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View that venue' }).getAttribute('href')).toBe('/discover/grd_001');
  });

  it('an unknown place says so', async () => {
    vi.spyOn(discoveredService, 'get').mockRejectedValue(new ApiRequestError('Facility not found.', 404));
    renderApp('/explore/osm-way-999');
    expect(await screen.findByText('Place not found', {}, WAIT)).toBeTruthy();
  });
});

describe('the map', () => {
  const points: DiscoveredMapResult = {
    attribution: 'Facility data © OpenStreetMap contributors (ODbL); Wikidata (CC0).',
    dataAsOf: '2026-12-10T19:36:33.930Z',
    points: [
      { id: 'osm-way-1', name: 'Test Verified Ground', city: 'Islamabad', area: 'G-9', lat: 33.69, lng: 73.03, sports: ['Cricket'], verification: 'verified', sameAsVenueId: null },
      { id: 'osm-way-3', name: 'Tennis Court', city: 'Islamabad', area: null, lat: 33.7, lng: 73.06, sports: ['Tennis'], verification: 'unverified', sameAsVenueId: null },
      // The same place as a registered demo venue: drawn once, as the venue.
      { id: 'osm-way-4', name: 'Green Valley Arena', city: 'Islamabad', area: 'F-7', lat: 33.72, lng: 73.06, sports: ['Futsal'], verification: 'partially_verified', sameAsVenueId: 'grd_001' },
    ],
  };

  it('shows discovered places and Matchify venues as different markers, each place once, with a key and a list', async () => {
    vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    vi.spyOn(discoveredService, 'map').mockResolvedValue(points);
    const venues = (await discoveryService.mapPins({})).pins;
    expect(venues.some((v) => v.id === 'grd_001')).toBe(true);
    renderApp('/explore?view=map');
    expect(await screen.findByRole('region', { name: 'Map of sports facilities' }, WAIT)).toBeTruthy();
    // Venue pins are HTML markers; discovered places are circles (SVG paths).
    await waitFor(() => expect(document.querySelectorAll('.leaflet-marker-icon').length).toBe(venues.length), WAIT);
    await waitFor(() => expect(document.querySelectorAll('path.leaflet-interactive')).toHaveLength(2), WAIT);
    expect(screen.getByText(/2 discovered places and \d+ Matchify venues on the map \(1 discovered place is shown as the Matchify venue at the same spot\)/)).toBeTruthy();
    const key = screen.getByRole('list', { name: 'Map key' });
    expect(within(key).getByText(/Matchify venue \(bookable\)/)).toBeTruthy();
    expect(within(key).getByText(/Unverified discovered place/)).toBeTruthy();
    const list = screen.getByText('List the places on this map').closest('details') as HTMLElement;
    expect(within(list).getByRole('link', { name: 'Test Verified Ground' }).getAttribute('href')).toBe('/explore/osm-way-1');
    expect(document.querySelector('.leaflet-control-attribution')?.textContent).toMatch(/OpenStreetMap/);
  });

  it('still shows the discovered places if the venue layer fails', async () => {
    vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    vi.spyOn(discoveredService, 'map').mockResolvedValue(points);
    vi.spyOn(discoveryService, 'mapPins').mockRejectedValue(new Error('down'));
    renderApp('/explore?view=map');
    await waitFor(() => expect(document.querySelectorAll('path.leaflet-interactive')).toHaveLength(3), WAIT); // nothing to merge into
    expect(document.querySelectorAll('.leaflet-marker-icon')).toHaveLength(0);
  });
});

describe('finding Explore', () => {
  it('players have it in the menu, and Discover points to it as “not bookable here”', async () => {
    vi.spyOn(discoveredService, 'list').mockResolvedValue(result());
    signInAs('player');
    renderApp('/discover');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'Explore' }).getAttribute('href')).toBe('/explore');
    const link = screen.getByRole('link', { name: 'Explore other sports places on the map' });
    expect(link.parentElement!.textContent).toMatch(/not bookable here/);
  });
});
