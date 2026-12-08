// The public landing page: only real numbers and real venues, nothing invented.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp } from '@/test/renderApp';
import { statsService } from '@/services/statsService';

const WAIT = { timeout: 8000 };
afterEach(() => vi.restoreAllMocks());

describe('Landing page', () => {
  it('shows top-rated venues from the public directory and real platform numbers', async () => {
    vi.spyOn(statsService, 'publicStats').mockResolvedValue({ facilities: 12, players: 340, gamesPlayed: 0, openMatches: 5 });
    renderApp('/');
    const featured = await screen.findByRole('heading', { name: 'Top-rated places to play' }, WAIT);
    expect(featured).toBeTruthy();
    expect((await screen.findAllByText(/\/ hr/, {}, WAIT)).length).toBeGreaterThan(0);
    const numbers = await screen.findByRole('region', { name: 'Matchify in numbers' }, WAIT);
    expect(within(numbers).getByText('Facilities')).toBeTruthy();
    expect(within(numbers).queryByText('Games played')).toBeNull(); // zero is left out, not padded
    expect(screen.getByRole('heading', { name: 'One place for players, captains and owners' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Loved by the community/ })).toBeNull();
  });

  it('leaves the numbers out until there are some', async () => {
    vi.spyOn(statsService, 'publicStats').mockResolvedValue({ facilities: 1, players: 0, gamesPlayed: 0, openMatches: 0 });
    renderApp('/');
    await screen.findByRole('heading', { name: 'One place for players, captains and owners' }, WAIT);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByRole('region', { name: 'Matchify in numbers' })).toBeNull();
  });
});
