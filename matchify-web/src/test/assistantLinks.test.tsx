// Phase 5.3: the pages the assistant's buttons open honour what the link asks for, and the facility page's slot-times
// line is not presented as opening hours. Demo data; no server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderApp, signInAs } from '@/test/renderApp';
import { discoveryService } from '@/services/discoveryService';
import { addDaysISO, todayISO } from '@/utils/slotTime';

const WAIT = { timeout: 6000 };
afterEach(() => vi.restoreAllMocks());

describe('links from the assistant', () => {
  it('“Cheapest first” (/discover?sort=price_asc) opens Discover sorted by price, low to high', async () => {
    const search = vi.spyOn(discoveryService, 'search');
    signInAs('player');
    renderApp('/discover?sort=price_asc');
    const sort = (await screen.findByRole('combobox', { name: 'Sort facilities' }, WAIT)) as HTMLSelectElement;
    expect(sort.value).toBe('price_asc');
    await waitFor(() => expect(search).toHaveBeenCalled(), WAIT);
    expect(search.mock.calls.every(([q]) => q?.sort === 'price_asc')).toBe(true);
  });

  it('an unknown sort in the link is ignored', async () => {
    signInAs('player');
    renderApp('/discover?sort=drop_table');
    expect(((await screen.findByRole('combobox', { name: 'Sort facilities' }, WAIT)) as HTMLSelectElement).value).toBe('recommended');
  });

  it('a venue button with a day (/discover/:id?date=…) opens that day’s availability', async () => {
    signInAs('player');
    renderApp(`/discover/grd_001?date=${addDaysISO(todayISO(), 2)}`);
    const days = within(await screen.findByRole('group', { name: 'Choose a date' }, WAIT)).getAllByRole('button');
    expect(days.map((d) => d.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false', 'false', 'false', 'false']);
  });

  it('a past or malformed day in the link falls back to today (nothing outside the bookable week)', async () => {
    for (const date of ['2020-01-01', 'tomorrow', addDaysISO(todayISO(), 30)]) {
      signInAs('player');
      const view = renderApp(`/discover/grd_001?date=${date}`);
      const days = within(await screen.findByRole('group', { name: 'Choose a date' }, WAIT)).getAllByRole('button');
      expect(days[0]!.getAttribute('aria-pressed')).toBe('true');
      view.unmount();
    }
  });
});

describe('facility details', () => {
  it('show the slot times on offer, never labelled as opening hours', async () => {
    signInAs('player');
    renderApp('/discover/grd_001');
    const info = await screen.findByRole('complementary', { name: 'Facility information' }, WAIT);
    expect(within(info).getByText(/^Slot times this week: /)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/opening hours|open every day|every day/i);
  });
});
