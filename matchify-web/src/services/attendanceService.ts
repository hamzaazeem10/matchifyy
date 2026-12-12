// No-show & attendance (6.8): the player's own reliability breakdown and the refund a cancellation would give now.
// Live only when the bookings module talks to the API; the demo build returns null and the UI hides these parts.
import { api, isLive } from './api';

export interface ReliabilityHistoryItem {
  id: string;
  reason: string; // no_show, no_show_auto, no_show_reversed, warning, suspension:<days>, revoked:<id>, late_cancellation
  delta: number;
  scoreAfter: number;
  at: string;
}

export interface MyReliability {
  score: number;
  tier: 'Excellent' | 'Good' | 'Fair' | 'Low';
  attended: number;
  noShows: number;
  lateCancellations: number;
  isNew: boolean;
  formula: string;
  suspendedUntil: string | null;
  history: ReliabilityHistoryItem[];
  tips: string[];
}

export interface CancellationPreview {
  allowed: boolean;
  refundPercent: number;
  refundAmount: number;
  reason: 'free' | 'partial' | 'cutoff_passed' | 'no_free_cancellation' | 'started' | 'not_cancellable';
  amount: number;
  freeUntil: string | null;
}

export const attendanceService = {
  async myReliability(): Promise<MyReliability | null> {
    if (!isLive('bookings')) return null;
    return api.get<MyReliability>('/players/me/reliability');
  },
  async cancellationPreview(bookingId: string): Promise<CancellationPreview | null> {
    if (!isLive('bookings')) return null;
    return api.get<CancellationPreview>(`/bookings/${bookingId}/cancellation-preview`);
  },
};

/** "Cancel now: refund Rs 1,500 (50%)" and friends, for the cancel dialog. */
export function previewSentence(p: CancellationPreview, pkr: (n: number) => string): string {
  if (!p.allowed) {
    return p.reason === 'no_free_cancellation'
      ? 'This facility doesn’t offer cancellation refunds online. Please contact them directly.'
      : 'The cancellation window for this booking has closed. Please contact the facility.';
  }
  if (p.reason === 'free') return `Cancel now: full refund of ${pkr(p.refundAmount)} if you’ve paid.`;
  return `Cancel now: refund ${pkr(p.refundAmount)} (${p.refundPercent}% of ${pkr(p.amount)}) if you’ve paid. This counts as a late cancellation, not a no-show.`;
}

export const historyLabel = (reason: string): string => {
  if (reason === 'no_show' || reason === 'no_show_auto') return 'Marked as a no-show';
  if (reason === 'no_show_reversed') return 'No-show removed';
  if (reason === 'warning') return 'No-show warning';
  if (reason.startsWith('suspension:')) return `Bookings paused for ${reason.split(':')[1]} days`;
  if (reason.startsWith('revoked:')) return 'Penalty lifted by an administrator';
  if (reason === 'late_cancellation') return 'Late cancellation';
  return 'Score updated';
};
