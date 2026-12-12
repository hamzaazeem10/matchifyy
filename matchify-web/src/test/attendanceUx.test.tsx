// No-show & attendance (6.8) UX: the paused-booking banner and breakdown, and the exact refund sentence.
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReliabilityStatus } from '@/components/bookings/ReliabilityStatus';
import { attendanceService, historyLabel, previewSentence, type CancellationPreview, type MyReliability } from '@/services/attendanceService';

const pkr = (n: number) => `Rs ${n.toLocaleString('en-PK')}`;
const base: MyReliability = {
  score: 52, tier: 'Fair', attended: 4, noShows: 3, lateCancellations: 1, isNew: false, formula: 'score = …',
  suspendedUntil: null, history: [{ id: '1', reason: 'suspension:7', delta: 0, scoreAfter: 52, at: '2026-12-10T10:00:00Z' }], tips: ['Turn up.'],
};
afterEach(() => vi.restoreAllMocks());

describe('reliability status', () => {
  it('shows a banner with the end date while booking is paused, plus the breakdown', async () => {
    vi.spyOn(attendanceService, 'myReliability').mockResolvedValue({ ...base, suspendedUntil: '2026-12-19T10:00:00Z' });
    render(<ReliabilityStatus />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/paused until 19 December 2026/);
    expect(screen.getByText(/52/)).toBeTruthy();
    expect(screen.getByText(/Bookings paused for 7 days/)).toBeTruthy();
    expect(screen.getByText('Turn up.')).toBeTruthy();
  });

  it('no banner when not paused; a quiet message on error; nothing in the demo build', async () => {
    const spy = vi.spyOn(attendanceService, 'myReliability').mockResolvedValue(base);
    const { unmount } = render(<ReliabilityStatus />);
    await screen.findByText(/Reliability:/);
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    spy.mockRejectedValue(new Error('down'));
    const second = render(<ReliabilityStatus />);
    expect(await screen.findByText(/couldn’t be loaded/)).toBeTruthy();
    second.unmount();
    spy.mockResolvedValue(null);
    const { container } = render(<ReliabilityStatus />);
    await vi.waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull());
    expect(container.textContent).toBe('');
  });
});

describe('cancel dialog wording', () => {
  const p = (o: Partial<CancellationPreview>): CancellationPreview => ({ allowed: true, refundPercent: 100, refundAmount: 3000, reason: 'free', amount: 3000, freeUntil: null, ...o });
  it.each([
    [p({}), /full refund of Rs 3,000/],
    [p({ refundPercent: 50, refundAmount: 1500, reason: 'partial' }), /refund Rs 1,500 \(50% of Rs 3,000\).*late cancellation/],
    [p({ allowed: false, refundPercent: 0, refundAmount: 0, reason: 'cutoff_passed' }), /window for this booking has closed/],
    [p({ allowed: false, refundPercent: 0, refundAmount: 0, reason: 'no_free_cancellation' }), /contact them directly/],
  ])('%#', (preview, expected) => expect(previewSentence(preview, pkr)).toMatch(expected));

  it('labels history entries in plain words', () => {
    expect(['no_show_auto', 'revoked:4', 'late_cancellation'].map(historyLabel)).toEqual(['Marked as a no-show', 'Penalty lifted by an administrator', 'Late cancellation']);
  });
});
