import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { discoveryService } from '@/services/discoveryService';

const WAIT = { timeout: 8000 };

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'geolocation');
});

const markers = (c: HTMLElement | Document = document) => Array.from(c.querySelectorAll<HTMLElement>('.leaflet-marker-icon'));

describe('Discover map', () => {
  it('switches to a map of every matching facility and back, keeping the view in the URL', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover');
    await screen.findAllByRole('link', { name: /, (Islamabad|Rawalpindi)\. / }, WAIT);

    const mapBtn = screen.getByRole('button', { name: 'Map' });
    expect(mapBtn.getAttribute('aria-pressed')).toBe('false');
    await user.click(mapBtn);
    expect(mapBtn.getAttribute('aria-pressed')).toBe('true');

    expect(await screen.findByText(/facilities? on the map/, {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(markers().length).toBeGreaterThanOrEqual(3), WAIT);
    const names = markers().map((m) => m.getAttribute('title'));
    expect(names).toContain('Green Valley Arena');
    expect(names).not.toContain('Satellite Town Turf Zone'); // closed facilities stay off the map too

    // A keyboard/screen-reader list mirrors the pins.
    const list = screen.getByText('List the facilities on this map').closest('details') as HTMLElement;
    expect(within(list).getByRole('link', { name: 'Green Valley Arena' }).getAttribute('href')).toMatch(/^\/discover\//);

    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(await screen.findByText(/facilities found/, {}, WAIT)).toBeTruthy();
    expect(markers()).toHaveLength(0);
  });

  it('applies the list filters to the map and opens a facility from a pin', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover?view=map');
    await waitFor(() => expect(markers().length).toBeGreaterThanOrEqual(3), WAIT);
    const before = markers().length;

    await user.type(screen.getByRole('searchbox', { name: 'Search facilities' }), 'saddar');
    await waitFor(() => expect(markers()).toHaveLength(1), WAIT);
    expect(before).toBeGreaterThan(1);

    // (Clicking the pin itself needs real layout, so the browser E2E covers that; here we use the list.)
    await user.click(screen.getByText('List the facilities on this map'));
    await user.click(screen.getByRole('link', { name: 'Saddar Sports Hub' }));
    expect(await screen.findByRole('heading', { name: 'Saddar Sports Hub', level: 1 }, WAIT)).toBeTruthy();
  });

  it('tells players about matching facilities that have no map location', async () => {
    vi.spyOn(discoveryService, 'mapPins').mockResolvedValue({ pins: [], withoutLocation: 2 });
    signInAs('player');
    renderApp('/discover?view=map');
    expect(await screen.findByText(/2 more haven’t added a map location yet/, {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/None of the matching facilities have a map location yet/);
  });

  it('shows an error with retry when the map data fails', async () => {
    const spy = vi.spyOn(discoveryService, 'mapPins').mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover?view=map');
    expect(await screen.findByText("We couldn't load the map", {}, WAIT)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    await waitFor(() => expect(markers().length).toBeGreaterThan(0), WAIT);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('pins the facility on its own page', async () => {
    signInAs('player');
    const { id } = (await discoveryService.search({ search: 'Green Valley' })).data[0];
    renderApp(`/discover/${id}`);
    expect(await screen.findByLabelText('Map showing Green Valley Arena', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(markers()).toHaveLength(1), WAIT);
  });
});

describe('Owner facility form: map location', () => {
  async function openAddFacility() {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/facilities');
    await user.click((await screen.findAllByRole('button', { name: /Add Facility/ }, WAIT))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Add Facility' }, WAIT);
    return { user, dialog };
  }

  it('fills the coordinates from the device location and shows the pin', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 33.7215123, longitude: 73.0560987 } } as GeolocationPosition));
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const { user, dialog } = await openAddFacility();
    await user.click(within(dialog).getByRole('button', { name: 'Use my current location' }));
    expect((within(dialog).getByLabelText('Latitude') as HTMLInputElement).value).toBe('33.72151');
    expect((within(dialog).getByLabelText('Longitude') as HTMLInputElement).value).toBe('73.05610');
    expect(await within(dialog).findByRole('region', { name: 'Map: click to place your facility' }, WAIT)).toBeTruthy();
    await waitFor(() => expect(markers(dialog)).toHaveLength(1), WAIT);
    expect(within(dialog).getByRole('button', { name: 'Hide map' }).getAttribute('aria-expanded')).toBe('true');

    await user.click(within(dialog).getByRole('button', { name: 'Clear location' }));
    expect((within(dialog).getByLabelText('Latitude') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(markers(dialog)).toHaveLength(0), WAIT);
  });

  it('explains when the location is refused', async () => {
    const getCurrentPosition = vi.fn((_ok: PositionCallback, fail?: PositionErrorCallback | null) => fail?.({ code: 1 } as GeolocationPositionError));
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const { user, dialog } = await openAddFacility();
    await user.click(within(dialog).getByRole('button', { name: 'Use my current location' }));
    expect(within(dialog).getByRole('alert').textContent).toMatch(/couldn’t get your location/);
  });

  it('needs both halves of a coordinate', async () => {
    const { user, dialog } = await openAddFacility();
    await user.type(within(dialog).getByLabelText('Latitude'), '33.7');
    fireEvent.submit(dialog.querySelector('form#facility-form') as HTMLFormElement);
    expect(await within(dialog).findByText('Add the longitude too, or clear the latitude.', {}, WAIT)).toBeTruthy();
  });
});
