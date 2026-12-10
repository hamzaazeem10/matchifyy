// "For you" (AI ground recommendations, Phase 3): picks with reasons backed by data, filters, and map places kept
// apart from bookable venues. Demo data and mocked API calls only; nothing reaches a server or an AI provider.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderApp, signInAs } from '@/test/renderApp';
import { RecommendationCard } from '@/components/recommendations/RecommendationCard';
import { NearbyPlaces } from '@/components/recommendations/NearbyPlaces';
import { aiService } from '@/services/aiService';
import type { VenueRecommendation } from '@/types';

const WAIT = { timeout: 8000 };
afterEach(() => vi.restoreAllMocks());

const list = () => screen.findByRole('list', { name: 'Recommended venues' }, WAIT);

describe('For you page (demo data)', () => {
  it('is in the player’s navigation and lists venues with reasons, each linking to its bookable page', async () => {
    signInAs('player');
    renderApp('/recommendations');
    expect(await screen.findByRole('heading', { name: 'For you', level: 1 }, WAIT)).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'For you' })).toBeTruthy();
    const items = within(await list()).getAllByRole('listitem');
    expect(items.length).toBeGreaterThan(0);
    for (const link of within(await list()).getAllByRole('link')) expect(link.getAttribute('href')).toMatch(/^\/discover\/grd_/);
    // Demo mode has no map places: nothing "nearby, not on Matchify" is invented.
    expect(screen.queryByText(/On the map nearby/i)).toBeNull();
  });

  it('filters by sport and says so in the reasons', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/recommendations');
    await list();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sport' }), 'sport_padel');
    await waitFor(() => expect(screen.getAllByText('Has Padel, the sport you chose').length).toBeGreaterThan(0), WAIT);
    const cards = within(await list()).getAllByRole('link');
    for (const c of cards) expect(within(c).getByText('Has Padel, the sport you chose')).toBeTruthy();
  });

  it('measures distance from a picked area', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/recommendations');
    await list();
    const area = screen.getByRole('combobox', { name: 'Choose your area' });
    await waitFor(() => expect(within(area).getAllByRole('option').length).toBeGreaterThan(1), WAIT);
    await user.selectOptions(area, within(area).getByRole('option', { name: /^F-7/ }));
    expect(await screen.findByText(/measured from F-7/, {}, WAIT)).toBeTruthy();
    expect((await screen.findAllByText(/km away/, {}, WAIT)).length).toBeGreaterThan(0);
  });

  it('shows an empty state, not an error, when nothing fits', async () => {
    vi.spyOn(aiService, 'recommendVenues').mockResolvedValue({
      data: [], page: 1, pageSize: 6, total: 0, totalPages: 1, location: null, fullyBooked: 2,
      preferences: { sports: [], sportSource: null, usualPricePerHour: null, hasHistory: false }, nearbyUnlisted: null,
    });
    signInAs('player');
    renderApp('/recommendations');
    expect(await screen.findByRole('heading', { name: 'No venues fit right now' }, WAIT)).toBeTruthy();
    expect(screen.getByText(/2 fully booked left out/)).toBeTruthy();
  });

  it('shows an error with a retry when loading fails', async () => {
    vi.spyOn(aiService, 'recommendVenues').mockRejectedValue(new Error('down'));
    signInAs('player');
    renderApp('/recommendations');
    expect(await screen.findByRole('heading', { name: 'We couldn’t load your recommendations' }, WAIT)).toBeTruthy();
  });

  it('is for players: owners are sent away', async () => {
    signInAs('ground_owner');
    renderApp('/recommendations');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'For you', level: 1 })).toBeNull(), WAIT);
  });
});

describe('recommendation card', () => {
  const base: VenueRecommendation = {
    facility: {
      id: 'grd_x', name: 'Test Arena', address: '', area: 'F-7', region: 'Islamabad', rating: 0, reviewsCount: 0,
      sports: [{ id: 'sport_futsal', name: 'Futsal' }], courtsCount: 1, startingPricePerHour: 0, openSlotsToday: 0,
    },
    score: 0.5,
    matchScore: null,
    reasons: [],
    explanations: [],
    openSlots: 2,
    openSlotsInTime: null,
  };
  const show = (rec: VenueRecommendation) => render(<MemoryRouter><RecommendationCard rec={rec} rank={1} /></MemoryRouter>);

  it('says when data is missing instead of filling it in', () => {
    show(base);
    expect(screen.getByText('No reviews yet')).toBeTruthy();
    expect(screen.getByText('Price not listed')).toBeTruthy();
    expect(screen.queryByText(/% match/)).toBeNull(); // nothing personal to match against
    expect(screen.queryByText('Why it’s here')).toBeNull(); // no reasons were given, so none are shown
    expect(screen.queryByText(/km away/)).toBeNull();
  });

  it('shows the match, distance and the reasons it was given', () => {
    show({ ...base, matchScore: 82, distanceKm: 1.4, reasons: ['Has Futsal, the sport you chose', '1.4 km from F-7'], facility: { ...base.facility, rating: 4.6, reviewsCount: 9, startingPricePerHour: 2500 } });
    expect(screen.getByText('82% match')).toBeTruthy();
    expect(screen.getByText('1.4 km away')).toBeTruthy();
    expect(screen.getByText('Has Futsal, the sport you chose')).toBeTruthy();
    expect(screen.getByText('(9)')).toBeTruthy();
  });
});

describe('map places nearby', () => {
  it('are labelled not bookable, link to Explore, and carry no price, rating or booking link', () => {
    render(
      <MemoryRouter>
        <NearbyPlaces
          label="F-7"
          nearby={{
            radiusKm: 10,
            attribution: 'Facility data © OpenStreetMap contributors (ODbL); Wikidata (CC0).',
            places: [{ id: 'osm-way-1', name: 'Jinnah Cricket Ground', city: 'Islamabad', area: 'F-9', sports: ['Cricket'], distanceKm: 2.1, verification: 'verified', bookable: false, path: '/explore/osm-way-1' }],
          }}
        />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /Jinnah Cricket Ground/ });
    expect(link.getAttribute('href')).toBe('/explore/osm-way-1');
    expect(within(link).getByText(/Not bookable/)).toBeTruthy();
    expect(screen.queryByText(/PKR|★|Book/)).toBeNull();
    expect(screen.getByText(/OpenStreetMap/)).toBeTruthy();
  });
});

describe('recommendation API calls (live mode)', () => {
  it('sends the filters the backend expects, and an area only when there is no device position', async () => {
    vi.stubEnv('VITE_LIVE_MODULES', 'ai');
    vi.resetModules();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const live = (await import('@/services/aiService')).aiService;
      await live.recommendVenues({ sport: 'sport_futsal', area: 'islamabad-f-7', lat: 33.7, lng: 73.05, amenities: ['Floodlights', 'Parking'], maxPrice: 3000, time: 'evening', includeFull: true, page: 2, pageSize: 6 });
      const url = new URL(String((fetchMock.mock.calls[0] as unknown as [string])[0]), 'http://x');
      expect(url.pathname).toBe('/api/ai/recommendations/venues');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        sport: 'sport_futsal', lat: '33.7', lng: '73.05', amenities: 'Floodlights,Parking', max_price: '3000', time: 'evening', include_full: 'true', page: '2', page_size: '6',
      });
      await live.recommendVenues({ area: 'islamabad-f-7' });
      const second = new URL(String((fetchMock.mock.calls[1] as unknown as [string])[0]), 'http://x');
      expect(Object.fromEntries(second.searchParams)).toEqual({ area: 'islamabad-f-7' });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
