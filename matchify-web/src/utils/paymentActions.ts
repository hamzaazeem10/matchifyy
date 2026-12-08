import type { PaymentWithDetails } from '@/types';

export interface RefundState {
  visible: boolean;
  /** Offered but not possible right now, with the reason for the owner. */
  disabledReason?: string;
}

/**
 * Whether a refund can be issued. UX only — the payment provider / backend decides.
 * A paid payment on a live (pending/confirmed) booking is refunded automatically when that booking is
 * cancelled, so refunding it directly would leave an active booking unpaid.
 */
export function getRefundState(payment: PaymentWithDetails): RefundState {
  if (payment.status !== 'paid') return { visible: false };
  if (payment.bookingStatus === 'pending' || payment.bookingStatus === 'confirmed') {
    return {
      visible: true,
      disabledReason: 'This booking is still active. Cancel the booking and the payment is refunded automatically.',
    };
  }
  return { visible: true };
}
