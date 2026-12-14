// Venue page "Getting there": address, map, starting point (device, area, or a click on the map), bike/car road
// distance and time from the API, and Google Maps directions. The route API is replaced by a spy (these tests never
// reach a routing provider); the backend's own tests cover the providers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GettingThere } from '@/components/facility/GettingThere';
import { geolocationMessage, useUserLocation } from '@/hooks/useUserLocation';
import { ApiRequestError } from '@/services/api';
import { formatDuration, routeService, type RouteInfo } from '@/services/routeService';
import { directionsUrl } from '@/utils/mapConfig';
import type { FacilityDetail } from '@/types';

const WAIT = { timeout: 8000 };
const facility = {
  id: '42', name: 'Route Arena', address: 'Plot 5, Main Road', area: 'F-7', region: 'Islamabad', latitude: 33.7215, longitude: 73.056,
} as unknown as FacilityDetail;

function Harness({ f = facility }: { f?: FacilityDetail }) {
  const where = useUserLocation();
  return <GettingThere facility={f} where={where} />;
}

const answer = (over: Partial<RouteInfo> = {}): RouteInfo => ({
  mode: 'car', provider: 'osrm', distanceMeters: 5234, durationSeconds: 611, approximate: false, note: null, traffic: false,
  path: [[33.69, 73.05], [33.7215, 73.056]], destination: { lat: 33.7215, lng: 73.056 }, attribution: 'Route © OSRM, map data © OpenStreetMap contributors', ...over,
});

let geoMock: { getCurrentPosition: ReturnType<typeof vi.fn> };
beforeEach(() => {
  localStorage.clear();
  routeService.clearCache();
  vi.spyOn(routeService, 'available').mockReturnValue(true);
  geoMock = { getCurrentPosition: vi.fn() };
  Object.defineProperty(navigator, 'geolocation', { value: geoMock, configurable: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'geolocation');
});

describe('Getting there', () => {
  it('asks for nothing until the player chooses; then shows the real road figures and switches Bike/Car', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(routeService, 'route').mockImplementation(async (_id, _from, mode) =>
      mode === 'bike' ? answer({ mode: 'bike', approximate: true, note: 'Approximate: motorcycle routing isn’t available from the current map provider, so this uses the car route and car travel time.' }) : answer());
    render(<Harness />);
    expect(screen.getByText(/Plot 5, Main Road, F-7, Islamabad/)).toBeTruthy();
    expect(geoMock.getCurrentPosition).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();

    geoMock.getCurrentPosition.mockImplementation((ok: PositionCallback) => ok({ coords: { latitude: 33.690012, longitude: 73.050098 } } as GeolocationPosition));
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    // Asked once, never watched.
    expect(geoMock.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Road distance', {}, WAIT)).toBeTruthy();
    expect(spy).toHaveBeenLastCalledWith('42', expect.objectContaining({ lat: 33.690012, source: 'device' }), 'bike');
    expect(screen.getByText('By bike (approx.)')).toBeTruthy();
    expect(screen.getByText(/≈ 10 min/)).toBeTruthy();
    expect(screen.getByText(/Approximate: motorcycle routing isn’t available/)).toBeTruthy();
    expect(screen.getByText('5.2 km')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Car' }));
    expect(await screen.findByText('By car', {}, WAIT)).toBeTruthy();
    expect(screen.queryByText(/approx\./)).toBeNull();
    expect(screen.getByText('10 min')).toBeTruthy();
    // Directions: device start is left to Google Maps (no coordinates in the link); car opens in driving mode.
    const link = screen.getByRole('link', { name: /Get directions/ }).getAttribute('href')!;
    expect(link).toBe('https://www.google.com/maps/dir/?api=1&destination=33.7215,73.056&travelmode=driving');
    // Stored on this device only to about 100 m.
    expect(JSON.parse(localStorage.getItem('matchify_location')!)).toMatchObject({ lat: 33.69, lng: 73.05 });
  });

  it('denied, unavailable and timed-out location each explain the way forward; an area still works', async () => {
    const user = userEvent.setup();
    vi.spyOn(routeService, 'route').mockResolvedValue(answer());
    render(<Harness />);
    for (const [code, text] of [[1, /permission was denied for this site/], [2, /GPS may be switched off/], [3, /took too long/]] as const) {
      geoMock.getCurrentPosition.mockImplementationOnce((_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code } as GeolocationPositionError));
      await user.click(screen.getByRole('button', { name: 'Use my location' }));
      expect((await screen.findByRole('alert')).textContent).toMatch(text);
    }
    await user.selectOptions(screen.getByRole('combobox', { name: 'Or choose your starting area' }), 'G-11, Islamabad');
    expect(await screen.findByText('Road distance', {}, WAIT)).toBeTruthy();
    // A chosen area is a real origin, so it is put in the Google Maps link.
    expect(screen.getByRole('link', { name: /Get directions/ }).getAttribute('href')).toContain('origin=33.6685,72.9985');
  });

  it('a browser without geolocation does not crash', async () => {
    Reflect.deleteProperty(navigator, 'geolocation');
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/can’t share its location/);
  });

  it('a routing failure keeps the map and directions, and labels the straight-line figure as not road distance', async () => {
    const user = userEvent.setup();
    vi.spyOn(routeService, 'route').mockRejectedValue(new ApiRequestError('down', 503));
    render(<Harness />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Or choose your starting area' }), 'Saddar, Rawalpindi');
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert.textContent).toMatch(/aren’t available right now/);
    expect(alert.textContent).toMatch(/not the road distance/);
    expect(screen.queryByText('Road distance')).toBeNull();
    expect(screen.getByRole('link', { name: /Get directions/ })).toBeTruthy();
  });

  it('no road route (422) and rate limit (429) have their own messages', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(routeService, 'route').mockRejectedValueOnce(new ApiRequestError('x', 422)).mockRejectedValueOnce(new ApiRequestError('x', 429));
    render(<Harness />);
    const area = screen.getByRole('combobox', { name: 'Or choose your starting area' });
    await user.selectOptions(area, 'F-7, Islamabad');
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/No road route/);
    await user.selectOptions(area, 'Blue Area, Islamabad');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Too many route requests/), WAIT);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('demo mode (no server) shows a straight-line distance, clearly labelled, and calls nothing', async () => {
    vi.mocked(routeService.available).mockReturnValue(false);
    const spy = vi.spyOn(routeService, 'route');
    const user = userEvent.setup();
    render(<Harness />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Or choose your starting area' }), 'G-11, Islamabad');
    expect(screen.getByText(/in a straight line\. Road distance and travel time need the live server/)).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  it('a venue without a map pin shows its address and an address search link, and no route controls', () => {
    render(<Harness f={{ ...facility, latitude: undefined, longitude: undefined }} />);
    expect(screen.getByText(/hasn’t set its exact location/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /search for it in Google Maps/ }).getAttribute('href')).toContain(encodeURIComponent('Plot 5, Main Road'));
    expect(screen.queryByRole('button', { name: 'Use my location' })).toBeNull();
  });
});

describe('helpers', () => {
  it('formats durations and builds directions links', () => {
    expect(formatDuration(30)).toBe('1 min');
    expect(formatDuration(611)).toBe('10 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3900)).toBe('1 h 5 min');
    expect(directionsUrl({ lat: 1, lng: 2 })).toBe('https://www.google.com/maps/dir/?api=1&destination=1,2');
    expect(directionsUrl({ lat: 1, lng: 2 }, { mode: 'bike', origin: { lat: 3, lng: 4 } })).toBe('https://www.google.com/maps/dir/?api=1&destination=1,2&origin=3,4');
    expect(geolocationMessage({ code: 99 })).toMatch(/couldn’t find your location/);
  });
});
