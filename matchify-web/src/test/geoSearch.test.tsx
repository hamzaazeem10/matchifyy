// Discover geo UX: quick radius chips, a radius-aware empty state that offers a wider search, and the bounding box
// sent for "Search this area". Demo data / mocked API; no network.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { discoveryService } from '@/services/discoveryService';
import * as apiModule from '@/services/api';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const F7 = { label: 'F-7, Islamabad', lat: 33.7215, lng: 73.056, source: 'preset' };

describe('Discover radius search', () => {
  it('offers 5 km / 10 km chips once a location is set, and sorts nearest first when one is picked', async () => {
    localStorage.setItem('matchify_location', JSON.stringify(F7));
    const search = vi.spyOn(discoveryService, 'search');
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover');
    const chip = await screen.findByRole('button', { name: 'Within 5 km' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    await user.click(chip);
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ maxDistanceKm: 5, sort: 'distance' })));
    expect(screen.getByRole('button', { name: 'Within 5 km' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('when nothing is within the radius, offers the next one up in one tap', async () => {
    localStorage.setItem('matchify_location', JSON.stringify(F7));
    const search = vi.spyOn(discoveryService, 'search').mockResolvedValue({ data: [], page: 1, pageSize: 9, total: 0, totalPages: 1 });
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover');
    await user.click(await screen.findByRole('button', { name: 'Within 5 km' }));
    expect(await screen.findByText('No facilities within 5 km')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try 10 km' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ maxDistanceKm: 10 })));
  });
});

describe('Search this area', () => {
  it('sends the map area as a bounding box to the API', async () => {
    vi.spyOn(apiModule, 'isLive').mockReturnValue(true);
    const get = vi.spyOn(apiModule.api, 'get').mockResolvedValue({ pins: [], withoutLocation: 0 });
    await discoveryService.mapPins({ bbox: { minLat: 33.6, maxLat: 33.75, minLng: 72.9, maxLng: 73.1 } });
    expect(get).toHaveBeenCalledWith('/facilities/map', { params: expect.objectContaining({ min_lat: 33.6, max_lat: 33.75, min_lng: 72.9, max_lng: 73.1 }) });
  });
});
