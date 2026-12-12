import { api, ApiRequestError, isLive, mockDelay } from './api';
import { formatPKR } from '@/utils/formatters';
import type { PaginatedResponse } from '@/types';

/**
 * The Matchify wallet. Players top up and pay for bookings from it; refunds of wallet payments land back in it;
 * owners receive what players paid by wallet once a session is completed, and can withdraw it.
 * Top-ups and withdrawals are simulated for this project: no real money moves. The backend keeps the
 * ledger (every change is one idempotent database entry), so the UI only displays balances it is given.
 */

export type WalletTransactionType = 'topup' | 'booking_payment' | 'refund' | 'payout' | 'earning' | 'earning_reversal' | 'adjustment';

export interface WalletTransaction {
  id: string;
  amount: number; // positive adds to the balance, negative takes from it
  type: WalletTransactionType;
  balanceAfter: number;
  bookingId?: string;
  bookingReference?: string;
  description: string;
  createdAt: string;
}

export interface WalletOverview {
  balance: number;
  recent: WalletTransaction[];
  /** false: top-ups and withdrawals are switched off (no payment provider). Missing (demo mode, older API) = on. */
  demoMoney?: boolean;
  /** true when the server takes card payments through Stripe Checkout. */
  cardPayments?: boolean;
}

export interface WalletMoveResult {
  balance: number;
  transaction: WalletTransaction;
}

export const WALLET_MIN_AMOUNT = 100;
/** Smallest card payment (Stripe's own minimum is about USD 0.50). */
export const CARD_MIN_AMOUNT = 500;

export interface CardCheckoutResult {
  status: 'paid' | 'open' | 'expired' | 'failed';
  amount: number;
  balance: number;
  credited: boolean;
}
export const WALLET_MAX_AMOUNT = 50_000;

export const walletTypeLabels: Record<WalletTransactionType, string> = {
  topup: 'Top-up',
  booking_payment: 'Booking payment',
  refund: 'Refund',
  payout: 'Withdrawal',
  earning: 'Booking earnings',
  earning_reversal: 'Earnings returned',
  adjustment: 'Adjustment',
};

/** The wallet goes live together with bookings. */
const walletMock = () => !isLive('bookings');

// ---------------------------------------------------------------------------
// MOCK LEDGER (demo mode only)
// ---------------------------------------------------------------------------
const ledgers = new Map<string, WalletTransaction[]>();
const keys = new Map<string, { userId: string; tx: WalletTransaction }>();
let nextId = 1;

const ledger = (userId: string) => {
  let list = ledgers.get(userId);
  if (!list) {
    list = [];
    ledgers.set(userId, list);
  }
  return list;
};
const balanceOf = (userId: string) => ledger(userId)[0]?.balanceAfter ?? 0;

/** Mock-only: posts one ledger entry, refusing to go below zero. Used by the mock booking service too. */
export function postMockWallet(
  userId: string,
  amount: number,
  type: WalletTransactionType,
  key: string,
  description: string,
  booking?: { id: string; reference: string },
): WalletTransaction {
  const prior = keys.get(key);
  if (prior) {
    if (prior.userId !== userId) throw new ApiRequestError('Please refresh the page and try again.', 409);
    return prior.tx;
  }
  const balance = balanceOf(userId);
  if (balance + amount < 0) {
    if (type === 'booking_payment') {
      throw new ApiRequestError(
        `Your wallet balance (${formatPKR(balance)}) is not enough for this booking. Top up ${formatPKR(-(balance + amount))} or choose another payment method.`,
        402,
      );
    }
    throw new ApiRequestError(`Not enough wallet balance (${formatPKR(balance)}).`, 409);
  }
  const tx: WalletTransaction = {
    id: String(nextId++),
    amount,
    type,
    balanceAfter: balance + amount,
    ...(booking ? { bookingId: booking.id, bookingReference: booking.reference } : {}),
    description,
    createdAt: new Date().toISOString(),
  };
  ledger(userId).unshift(tx);
  keys.set(key, { userId, tx });
  return tx;
}

/** Mock-only: the current balance, for the booking flow. */
export function peekMockBalance(userId: string): number {
  return balanceOf(userId);
}

function checkAmount(amount: number) {
  if (!Number.isInteger(amount)) throw new ApiRequestError('Use whole rupees.', 400);
  if (amount < WALLET_MIN_AMOUNT) throw new ApiRequestError(`The smallest amount is ${formatPKR(WALLET_MIN_AMOUNT)}.`, 400);
  if (amount > WALLET_MAX_AMOUNT) throw new ApiRequestError(`The largest amount at once is ${formatPKR(WALLET_MAX_AMOUNT)}.`, 400);
}

export const walletService = {
  async get(userId: string): Promise<WalletOverview> {
    if (walletMock()) return mockDelay({ balance: balanceOf(userId), recent: ledger(userId).slice(0, 10).map((t) => ({ ...t })) }, 250);
    return api.get<WalletOverview>('/wallet');
  },

  async transactions(userId: string, page = 1, pageSize = 20, type?: string): Promise<PaginatedResponse<WalletTransaction>> {
    if (walletMock()) {
      const all = ledger(userId).filter((t) => !type || t.type === type);
      const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
      const current = Math.min(Math.max(1, page), totalPages);
      return mockDelay(
        { data: all.slice((current - 1) * pageSize, current * pageSize).map((t) => ({ ...t })), page: current, pageSize, total: all.length, totalPages },
        300,
      );
    }
    return api.get<PaginatedResponse<WalletTransaction>>('/wallet/transactions', { params: { page, page_size: pageSize, ...(type ? { type } : {}) } });
  },

  /** Demo top-up. The same key never adds money twice (double-clicks, retries). */
  async topUp(userId: string, amount: number, idempotencyKey: string): Promise<WalletMoveResult> {
    if (walletMock()) {
      checkAmount(amount);
      const transaction = postMockWallet(userId, amount, 'topup', idempotencyKey, 'Wallet top-up (demo)');
      return mockDelay({ balance: balanceOf(userId), transaction: { ...transaction } }, 500);
    }
    return api.post<WalletMoveResult>('/wallet/topup', { amount, idempotency_key: idempotencyKey });
  },

  /**
   * Card payment through Stripe Checkout: returns Stripe's payment page. After paying, Stripe sends the player back to
   * `returnPath` with `card_checkout=<id>` (or `card_checkout=cancelled`); then call confirmCardCheckout.
   */
  async startCardCheckout(amount: number, returnPath: string, idempotencyKey: string): Promise<{ checkoutId: string; url: string }> {
    return api.post<{ checkoutId: string; url: string }>('/wallet/card-checkout', { amount, return_path: returnPath, idempotency_key: idempotencyKey });
  },

  /** Checks a card payment with Stripe and adds it to the wallet (once, however often it's called). */
  async confirmCardCheckout(checkoutId: string): Promise<CardCheckoutResult> {
    return api.post<CardCheckoutResult>('/wallet/card-checkout/confirm', { checkout_id: checkoutId });
  },

  /** Demo withdrawal for facility owners. */
  async withdraw(userId: string, amount: number, idempotencyKey: string): Promise<WalletMoveResult> {
    if (walletMock()) {
      checkAmount(amount);
      const transaction = postMockWallet(userId, -amount, 'payout', idempotencyKey, 'Payout to bank account (demo)');
      return mockDelay({ balance: balanceOf(userId), transaction: { ...transaction } }, 500);
    }
    return api.post<WalletMoveResult>('/wallet/payout', { amount, idempotency_key: idempotencyKey });
  },
};
