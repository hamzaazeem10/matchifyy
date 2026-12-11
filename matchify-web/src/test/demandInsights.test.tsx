// Demand insights card (Phase 6): patterns only with enough history, honest "no history", reliability shown.
// The API is mocked; nothing reaches a server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { DemandInsightsCard } from '@/components/ai/DemandInsights';
import { aiService } from '@/services/aiService';
import type { DemandInsights } from '@/types';

afterEach(() => vi.restoreAllMocks());

const good: DemandInsights = {
  facilityId: '3',
  sufficiency: { level: 'good', pastSlots: 168, daysOfHistory: 56, note: '168 past slots over 56 days.' },
  overallFillRate: 0.5,
  busiest: [{ dow: 5, hour: 19, label: 'Fridays 7 PM', offered: 8, booked: 8, fillRate: 1 }],
  underused: [{ dow: 2, hour: 10, label: 'Tuesdays 10 AM', offered: 8, booked: 0, fillRate: 0 }],
  bySport: [{ sport: 'Futsal', offered: 168, booked: 84, fillRate: 0.5, area: { venues: 3, fillRate: 0.33 } }],
  backtest: { status: 'evaluated', method: 'm', testDays: 14, testSlots: 42, brier: { patterns: 0.1, baseline: 0.25 }, dailyMae: { patterns: 0.4, baseline: 1.2 }, beatsBaseline: true },
  limitations: ['Suggestions only: nothing here changes your prices, slots or bookings.'],
};

describe('demand insights card', () => {
  it('shows full and empty windows, the city comparison and how reliable it was', async () => {
    vi.spyOn(aiService, 'demandInsights').mockResolvedValue(good);
    render(<DemandInsightsCard facilityId="3" name="Arena" />);
    expect(await screen.findByText('Fridays 7 PM')).toBeTruthy();
    expect(screen.getByText('Tuesdays 10 AM')).toBeTruthy();
    expect(screen.getByText(/city average 33% across 3 venues/)).toBeTruthy();
    expect(screen.getByText(/off by 0.4 bookings a day on average, vs 1.2/)).toBeTruthy();
    expect(screen.getByText('Enough history')).toBeTruthy();
    expect(screen.getByText(/nothing here changes your prices/)).toBeTruthy();
  });

  it('says plainly when there is no history, with no patterns', async () => {
    vi.spyOn(aiService, 'demandInsights').mockResolvedValue({
      ...good, sufficiency: { level: 'none', pastSlots: 0, daysOfHistory: 0, note: 'No past slots yet.' }, overallFillRate: null, busiest: [], underused: [], bySport: [],
      backtest: { status: 'insufficient_data', method: 'm', testDays: 14, testSlots: 0, reason: 'needs 30+ earlier slots' }, limitations: [],
    });
    render(<DemandInsightsCard facilityId="3" />);
    expect(await screen.findByText('No history yet')).toBeTruthy();
    expect(screen.queryByText('Consistently full')).toBeNull();
    expect(screen.getByText(/Not checked yet: needs 30\+ earlier slots/)).toBeTruthy();
  });

  it('stays out of the way when it fails or no venue is chosen', async () => {
    vi.spyOn(aiService, 'demandInsights').mockRejectedValue(new Error('down'));
    const { container } = render(<DemandInsightsCard facilityId="3" />);
    await waitFor(() => expect(container.textContent).toBe(''));
    const { container: none } = render(<DemandInsightsCard />);
    expect(none.textContent).toBe('');
  });
});
