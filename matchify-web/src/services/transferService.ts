import { api, downloadFile, isLive } from './api';

/*
 * Manual owner-to-player payments (the API's payments/manual.ts). Players pay the venue owner from their own banking
 * app and tell Matchify what they sent; the owner checks their account and approves or rejects. Matchify never moves
 * money. These need the live server: there is no demo version of a real bank transfer.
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

export interface PaymentAccountInput extends Payee {
  advancePercent: number;
  /** A data URL to set a new QR code, null to remove it, undefined to keep it. */
  qrImage?: string | null;
}

export const MAX_QR_BYTES = 512 * 1024;
export const MAX_RECEIPT_BYTES = 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Reads a picked image as a data URL, after checking its type and size (the server checks its bytes again). */
export function readImage(file: File, maxBytes: number): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) return Promise.reject(new Error('Choose a PNG, JPEG or WebP image.'));
  if (file.size > maxBytes) return Promise.reject(new Error(`The image must be at most ${Math.round(maxBytes / 1024)} KB.`));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That image couldn’t be read. Try another one.'));
    reader.readAsDataURL(file);
  });
}

const path = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}/payment`;

export const transferService = {
  available: () => isLive('bookings'),
  get: (bookingId: string) => api.get<TransferView>(path(bookingId)),
  submit: (bookingId: string, body: { amount: number; reference: string; receiptImage?: string }) => api.post<TransferView>(`${path(bookingId)}/submission`, body),
  review: (bookingId: string, body: { decision: 'approve' } | { decision: 'reject'; note: string }) => api.post<TransferView>(`${path(bookingId)}/review`, body),
  recordBalance: (bookingId: string) => api.post<unknown>(`${path(bookingId)}/balance`, {}),
  /** The venue's QR code or the player's receipt, as an object URL (revoke it when done). */
  async image(bookingId: string, which: 'qr' | 'receipt'): Promise<string> {
    const { blob } = await downloadFile(`${path(bookingId)}/${which}`, {});
    return URL.createObjectURL(blob);
  },

  getAccount: () => api.get<{ account: PaymentAccount | null }>('/owners/me/payment-account').then((r) => r.account),
  saveAccount: (input: PaymentAccountInput) => api.put<{ account: PaymentAccount }>('/owners/me/payment-account', input).then((r) => r.account),
  removeAccount: () => api.delete<{ account: null }>('/owners/me/payment-account'),
  async accountQr(): Promise<string> {
    const { blob } = await downloadFile('/owners/me/payment-account/qr', {});
    return URL.createObjectURL(blob);
  },
};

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
