// Admin AI page, "How players book": the anonymised behaviour summary, including the fixed no-show rate and the
// cancellation, weekend and sport figures. The API is mocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, signInAs } from '@/test/renderApp';
import { aiService } from '@/services/aiService';
import type { AiStatus } from '@/types';

afterEach(() => vi.restoreAllMocks());

describe('admin behaviour summary', () => {
  it('shows no-shows, cancellations, weekend share and top sports', async () => {
    const demo = await aiService.status();
    vi.spyOn(aiService, 'status').mockResolvedValue({
      ...demo,
      behaviour: {
        bookings: 240, busiest_hour: 20, busiest_day: 5, weekend_share: 0.42, avg_lead_hours: 30, prepaid_share: 0.35, repeat_share: 0.8,
        noshow_rate: 0.087, cancel_rate: 0.05, late_cancel_share: 0.25,
        top_sports: [{ sport: 'Futsal', share: 0.5 }, { sport: 'Padel', share: 0.3 }],
      },
    } as AiStatus);
    signInAs('admin');
    renderApp('/admin/ai');
    const card = await screen.findByLabelText('How players book');
    const c = within(card);
    expect(c.getByText(/240 bookings/)).toBeTruthy();
    expect(c.getByText('9%')).toBeTruthy(); // no-show rate
    expect(c.getByText('42%')).toBeTruthy(); // weekend share
    expect(c.getByText(/within 24 h/)).toBeTruthy();
    expect(c.getByText('Futsal 50%, Padel 30%')).toBeTruthy();
  });
});
