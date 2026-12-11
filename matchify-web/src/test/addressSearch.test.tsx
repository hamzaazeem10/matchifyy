// Address search (OpenStreetMap through the API): searches only on request, shows attribution, picks a result, and
// fills the facility form without overwriting what the owner typed. geoService is mocked: no network.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AddressSearch } from '@/components/map/AddressSearch';
import { geoService, type GeoResult } from '@/services/geoService';

afterEach(() => vi.restoreAllMocks());

const f7: GeoResult = { label: 'F-7 Markaz, Islamabad, Pakistan', lat: 33.7215, lng: 73.056, area: 'F-7', city: 'Islamabad' };

describe('address search', () => {
  it('searches only when asked (not per keystroke), lists results with attribution, and picks one', async () => {
    const user = userEvent.setup();
    const search = vi.spyOn(geoService, 'search').mockResolvedValue([f7]);
    const onPick = vi.fn();
    render(<AddressSearch onPick={onPick} />);
    await user.type(screen.getByRole('searchbox'), 'F-7 Markaz');
    expect(search).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /search/i }));
    expect(search).toHaveBeenCalledWith('F-7 Markaz');
    expect(await screen.findByText(/© OpenStreetMap contributors/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: f7.label }));
    expect(onPick).toHaveBeenCalledWith(f7);
  });

  it('Enter searches without submitting the surrounding form', async () => {
    const search = vi.spyOn(geoService, 'search').mockResolvedValue([]);
    const submit = vi.fn((e: Event) => e.preventDefault());
    render(
      <form onSubmit={(e) => submit(e.nativeEvent)}>
        <AddressSearch onPick={vi.fn()} />
      </form>,
    );
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'Blue Area' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(search).toHaveBeenCalledWith('Blue Area');
    expect(submit).not.toHaveBeenCalled();
    expect(await screen.findByText(/No places found/)).toBeTruthy();
  });

  it('explains too-short queries and service outages', async () => {
    const user = userEvent.setup();
    vi.spyOn(geoService, 'search').mockRejectedValue(new Error('Address search isn’t available right now. You can still place the pin on the map.'));
    render(<AddressSearch onPick={vi.fn()} />);
    await user.type(screen.getByRole('searchbox'), 'ab');
    await user.click(screen.getByRole('button', { name: /search/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/at least 3 characters/);
    await user.type(screen.getByRole('searchbox'), 'c street');
    await user.click(screen.getByRole('button', { name: /search/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/place the pin on the map/);
  });

  it('demo mode searches the launch-area presets', async () => {
    const found = await geoService.search('g-11');
    expect(found[0]).toMatchObject({ area: 'G-11', city: 'Islamabad' });
  });
});
