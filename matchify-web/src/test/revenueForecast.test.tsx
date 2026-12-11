// Revenue forecast card: totals and range, per-day split, honest reliability and empty states. API mocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { RevenueForecastCard } from '@/components/ai/RevenueForecast';
import { aiService } from '@/services/aiService';
import type { RevenueForecast } from '@/types';

afterEach(() => vi.restoreAllMocks());

const data: RevenueForecast = {
  facilityId: '3',
  source: 'history',
  days: [{ date: '2099-01-02', confirmed: 2500, expected: 4500, low: 2500, high: 6500, openSlots: 2, bookedSlots: 1 }],
  total: { confirmed: 2500, expected: 4500, low: 2500, high: 6500 },
  typicalPerDay: 3000,
  backtest: { status: 'evaluated', method: 'm', testDays: 14, predicted: 42000, actual: 42000, dailyError: 0.333 },
  limitations: ['Booking value at slot prices, not money collected: payments, refunds and no-shows aren’t taken off.'],
};
const text = (s: string) => (_: string, el: Element | null) => el?.tagName === 'P' && (el.textContent ?? '').replace(/\s+/g, ' ').includes(s);

describe('revenue forecast card', () => {
  it('shows expected, already booked, the range and how far off it was', async () => {
    vi.spyOn(aiService, 'revenueForecast').mockResolvedValue(data);
    render(<RevenueForecastCard facilityId="3" name="Arena" />);
    expect(await screen.findByText('From past bookings')).toBeTruthy();
    expect(screen.getByText(/1 booked, 2 open/)).toBeTruthy();
    expect(screen.getByText(text('off by about 33% day to day'))).toBeTruthy();
    expect(screen.getByText(/not money collected/)).toBeTruthy();
    expect(screen.getByText(/A usual day over the last 8 weeks/)).toBeTruthy();
  });

  it('says so when there are no slots, and hides itself if the request fails', async () => {
    vi.spyOn(aiService, 'revenueForecast').mockResolvedValueOnce({ ...data, days: [], typicalPerDay: null });
    render(<RevenueForecastCard facilityId="3" />);
    expect(await screen.findByText(/nothing to forecast/)).toBeTruthy();
    vi.spyOn(aiService, 'revenueForecast').mockRejectedValueOnce(new Error('403'));
    const { container } = render(<RevenueForecastCard facilityId="4" />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});
