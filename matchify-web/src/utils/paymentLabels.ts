import type { PaymentMethod, PaymentWithDetails } from '@/types';

export const paymentMethodLabels: Record<PaymentMethod, string> = {
  card: 'Card',
  bank_transfer: 'Bank transfer',
  wallet: 'Wallet',
  cash: 'Cash',
};

/** What to show where a transaction reference would be, when there isn't one. */
export function transactionLabel(p: PaymentWithDetails): string {
  if (p.transactionRef) return p.transactionRef;
  if (p.status === 'pending') return 'Awaiting payment';
  if (p.status === 'void') return 'Not charged';
  if (p.method === 'cash') return 'Paid in cash';
  return 'No transaction';
}
