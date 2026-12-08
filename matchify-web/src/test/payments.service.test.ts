import { describe, expect, it } from 'vitest';
import { paymentService } from '@/services/paymentService';
import { bookingService } from '@/services/bookingService';
import { getRefundState } from '@/utils/paymentActions';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { PaymentWithDetails } from '@/types';

async function find(query: Parameters<typeof paymentService.list>[0], pick: (p: PaymentWithDetails) => boolean = () => true) {
  const found = (await paymentService.list({ pageSize: 500, ...query })).data.find(pick);
  expect(found, 'expected the seed data to contain a matching payment').toBeTruthy();
  return found as PaymentWithDetails;
}

const sum = (list: { amount: number }[]) => list.reduce((t, p) => t + p.amount, 0);

describe('paymentService.list', () => {
  it('paginates and keeps tab counts consistent', async () => {
    const first = await paymentService.list({ page: 1, pageSize: 10 });
    expect(first.data).toHaveLength(10);
    expect(first.counts.paid + first.counts.pending + first.counts.failed + first.counts.refunded).toBe(first.counts.all);
    expect((await paymentService.list({ page: 2, pageSize: 10 })).data[0].id).not.toBe(first.data[0].id);
  });

  it('filters by status, method and search', async () => {
    const failed = await paymentService.list({ status: 'failed', pageSize: 500 });
    expect(failed.total).toBeGreaterThan(0);
    expect(failed.data.every((p) => p.status === 'failed')).toBe(true);
    expect(failed.counts.all).toBeGreaterThan(failed.total); // counts ignore the status filter

    const wallet = await paymentService.list({ method: 'wallet', pageSize: 500 });
    expect(wallet.data.every((p) => p.method === 'wallet')).toBe(true);

    const withRef = await find({ status: 'paid' }, (p) => !!p.transactionRef);
    const hit = await paymentService.list({ search: withRef.transactionRef, pageSize: 500 });
    expect(hit.data.map((p) => p.id)).toContain(withRef.id);
  });

  it('sorts by amount', async () => {
    const amounts = (await paymentService.list({ sort: 'amount_desc', pageSize: 50 })).data.map((p) => p.amount);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
  });

  it('derives payments from the same records as bookings', async () => {
    const payment = await find({});
    const booking = await bookingService.getById(payment.bookingId);
    expect(booking.payment.status).toBe(payment.status);
    expect(booking.payment.amount).toBe(payment.amount);
  });
});

describe('paymentService.getSummary (recomputed independently from raw bookings)', () => {
  it('matches revenue for today, pending and refunded', async () => {
    const summary = await paymentService.getSummary();
    const bookings = bookingService.getSnapshot();
    const paid = bookings.filter((b) => b.payment.status === 'paid').map((b) => ({ amount: b.payment.amount, date: b.booking_date }));

    expect(summary.revenueToday).toBe(sum(paid.filter((p) => p.date === todayISO())));
    expect(summary.revenueWeek).toBeGreaterThanOrEqual(summary.revenueToday);

    const pending = bookings.filter((b) => b.payment.status === 'pending' && (b.status === 'pending' || b.status === 'confirmed'));
    expect(summary.pendingAmount).toBe(sum(pending.map((b) => b.payment)));
    expect(summary.pendingCount).toBe(pending.length);

    const refunded = bookings.filter((b) => b.payment.status === 'refunded');
    expect(summary.refundedAmount).toBe(sum(refunded.map((b) => b.payment)));
  });

  it('does not count a cancelled booking’s unpaid payment as pending money', async () => {
    const summary = await paymentService.getSummary();
    const cancelledPending = bookingService.getSnapshot().filter((b) => b.status === 'cancelled' && b.payment.status === 'pending');
    const wrongTotal = sum(bookingService.getSnapshot().filter((b) => b.payment.status === 'pending').map((b) => b.payment));
    if (cancelledPending.length > 0) expect(summary.pendingAmount).toBeLessThan(wrongTotal);
  });
});

describe('paymentService.getRevenueSeries', () => {
  it('returns 7 days of collected revenue that adds up to the paid payments in that window', async () => {
    const series = await paymentService.getRevenueSeries('past7');
    expect(series).toHaveLength(7);
    expect(series.at(-1)?.date).toBe(todayISO());

    const start = addDaysISO(todayISO(), -6);
    const expected = sum(
      bookingService.getSnapshot().filter((b) => b.payment.status === 'paid' && b.booking_date >= start && b.booking_date <= todayISO()).map((b) => b.payment)
    );
    expect(series.reduce((t, p) => t + p.revenue, 0)).toBe(expected);
  });

  it('shows prepaid revenue for the next 7 days, all in the future', async () => {
    const series = await paymentService.getRevenueSeries('next7');
    expect(series).toHaveLength(7);
    expect(series.every((p) => p.date > todayISO())).toBe(true);
  });
});

describe('refunds', () => {
  it('refunds a paid payment on a finished booking and records it everywhere', async () => {
    const payment = await find({ status: 'paid' }, (p) => p.bookingStatus === 'completed');
    const before = await paymentService.getSummary();

    const updated = await paymentService.refund(payment.id);
    expect(updated.status).toBe('refunded');
    expect(updated.bookingStatus).toBe('completed'); // booking status is independent of payment status
    expect(updated.events.map((e) => e.label)).toContain('Payment refunded');

    const booking = await bookingService.getById(payment.bookingId);
    expect(booking.payment.status).toBe('refunded');
    expect(booking.history.map((e) => e.label)).toContain('Payment refunded');

    const after = await paymentService.getSummary();
    expect(after.refundedAmount).toBe(before.refundedAmount + payment.amount);
    expect(after.refundedCount).toBe(before.refundedCount + 1);
  });

  it('cannot refund the same payment twice', async () => {
    const already = await find({ status: 'refunded' });
    await expect(paymentService.refund(already.id)).rejects.toThrow(/already been refunded/);
  });

  it('cannot refund a payment that was never collected', async () => {
    const pending = await find({ status: 'pending' });
    await expect(paymentService.refund(pending.id)).rejects.toThrow(/only paid payments/i);
    const failed = await find({ status: 'failed' });
    await expect(paymentService.refund(failed.id)).rejects.toThrow(/only paid payments/i);
  });

  it('cannot refund a paid payment while the booking is still active', async () => {
    const active = await find({ status: 'paid' }, (p) => p.bookingStatus === 'confirmed');
    await expect(paymentService.refund(active.id)).rejects.toThrow(/still active/i);
    expect(getRefundState(active).disabledReason).toMatch(/cancel the booking/i);
  });

  it('reports a 404-style error for an unknown payment', async () => {
    await expect(paymentService.getById('nope')).rejects.toMatchObject({ statusCode: 404 });
    await expect(paymentService.refund('nope')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('getRefundState', () => {
  it('only offers refunds for paid payments', async () => {
    expect(getRefundState(await find({ status: 'pending' })).visible).toBe(false);
    expect(getRefundState(await find({ status: 'failed' })).visible).toBe(false);
    expect(getRefundState(await find({ status: 'refunded' })).visible).toBe(false);
    const finished = await find({ status: 'paid' }, (p) => p.bookingStatus === 'completed');
    expect(getRefundState(finished)).toEqual({ visible: true });
  });
});
