import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/*
 * Manual owner-to-player payments (the API's payments/manual.ts). The player pays the venue from their own bank app
 * and tells Matchify what they sent; the venue checks its account and approves or rejects. Matchify never moves money,
 * and a booking paid by transfer is confirmed only when the venue approves.
 */

export type TransferStatus = 'awaiting_submission' | 'awaiting_review' | 'rejected' | 'approved' | 'closed';

export interface Payee {
  accountTitle: string;
  bankName: string;
  accountNumber: string;
  instructions: string;
}

export interface TransferView {
  bookingId: string;
  reference: string;
  status: TransferStatus;
  amount: number;
  advanceDue: number;
  holdExpiresAt?: string;
  payee: Payee | null;
  payeeChanged: boolean;
  hasQr: boolean;
  submission?: { amount: number; reference: string; at: string; hasReceipt: boolean };
  reviewNote?: string;
  approvedAmount?: number;
  balanceDue?: number;
  balanceReceivedAt?: string;
  history: { event: string; by: string; amount?: number; note?: string; at: string }[];
  canSubmit: boolean;
  canReview: boolean;
}

export interface PaymentAccount extends Payee {
  hasQr: boolean;
  advancePercent: number;
  updatedAt: string;
}

/** qrImage: a data URL to set a new QR code, null to remove it, left out to keep it. */
export type PaymentAccountInput = Payee & { advancePercent: number; qrImage?: string | null };

export const transferStatusLabels: Record<TransferStatus, string> = {
  awaiting_submission: 'Waiting for your payment details',
  awaiting_review: 'Waiting for the venue to verify',
  rejected: 'Not verified: send the details again',
  approved: 'Payment verified',
  closed: 'Closed',
};

export const transferEventLabels: Record<string, string> = {
  created: 'Booking held for payment',
  submitted: 'Payment details sent',
  approved: 'Payment verified by the venue',
  rejected: 'Payment not verified',
  expired: 'Hold ran out',
  closed: 'Closed without verification',
  cancelled: 'Booking cancelled',
  balance_received: 'Balance received at the venue',
};

/** Same rule as the API: 6 to 24 digits, or an IBAN. */
export function accountNumberProblem(value: string): string | undefined {
  const n = value.replace(/[\s-]/g, '').toUpperCase();
  return /^(?:[0-9]{6,24}|PK[0-9]{2}[A-Z]{4}[0-9A-Z]{16}|[A-Z]{2}[0-9]{2}[0-9A-Z]{10,30})$/.test(n) ? undefined : 'Enter an account number (6 to 24 digits) or an IBAN.';
}

const path = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}/payment`;

export const useTransfer = (bookingId: string, enabled = true) =>
  useQuery({ queryKey: ['booking', bookingId, 'payment'], queryFn: ({ signal }) => api.get<TransferView>(path(bookingId), { signal }), enabled, staleTime: 0 });

/** A transfer change also changes the booking, its lists and the home screens. */
function useTransferChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => {
      for (const key of ['bookings', 'booking', 'dashboard']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useSubmitTransfer = (bookingId: string) =>
  useTransferChange((body: { amount: number; reference: string; receiptImage?: string }) => api.post<TransferView>(`${path(bookingId)}/submission`, body));
export const useReviewTransfer = (bookingId: string) =>
  useTransferChange((body: { decision: 'approve' } | { decision: 'reject'; note: string }) => api.post<TransferView>(`${path(bookingId)}/review`, body));
export const useRecordBalance = (bookingId: string) => useTransferChange(() => api.post<unknown>(`${path(bookingId)}/balance`));

export const usePaymentAccount = () =>
  useQuery({ queryKey: ['payment-account'], queryFn: ({ signal }) => api.get<{ account: PaymentAccount | null }>('/owners/me/payment-account', { signal }).then((r) => r.account) });

export function useSavePaymentAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: PaymentAccountInput) => api.put<{ account: PaymentAccount }>('/owners/me/payment-account', input).then((r) => r.account),
    onSuccess: (account) => client.setQueryData(['payment-account'], account),
  });
}

export function useRemovePaymentAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<{ account: null }>('/owners/me/payment-account'),
    onSuccess: () => client.setQueryData(['payment-account'], null),
  });
}
