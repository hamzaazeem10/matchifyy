import { describe, expect, it } from 'vitest';
import { bookingService } from '@/services/bookingService';
import { slotService } from '@/services/slotService';
import { getBookingActions } from '@/utils/bookingActions';
import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails } from '@/types';

const ALL = { pageSize: 500 } as const;

async function find(query: Parameters<typeof bookingService.list>[0], pick: (b: BookingWithDetails) => boolean = () => true) {
  const result = await bookingService.list({ ...ALL, ...query });
  const booking = result.data.find(pick);
  expect(booking, 'expected the seed data to contain a matching booking').toBeTruthy();
  return booking as BookingWithDetails;
}

describe('bookingService.list', () => {
  it('paginates and reports consistent counts', async () => {
    const first = await bookingService.list({ page: 1, pageSize: 10 });
    expect(first.data).toHaveLength(10);
    expect(first.total).toBe(first.counts.all);
    expect(first.counts.pending + first.counts.confirmed + first.counts.completed + first.counts.cancelled).toBe(first.counts.all);

    const second = await bookingService.list({ page: 2, pageSize: 10 });
    expect(second.data[0].id).not.toBe(first.data[0].id);
  });

  it('filters by status and keeps tab counts independent of the status filter', async () => {
    const pending = await bookingService.list({ status: 'pending', pageSize: 500 });
    expect(pending.data.every((b) => b.status === 'pending')).toBe(true);
    expect(pending.total).toBe(pending.counts.pending);
    expect(pending.counts.all).toBeGreaterThan(pending.total);
  });

  it('filters by payment status independently of booking status', async () => {
    const failedPayments = await bookingService.list({ paymentStatus: 'failed', pageSize: 500 });
    expect(failedPayments.total).toBeGreaterThan(0);
    expect(failedPayments.data.every((b) => b.payment.status === 'failed')).toBe(true);
  });

  it('searches by player name, booking reference and phone number', async () => {
    const sample = (await bookingService.list({ pageSize: 1 })).data[0];
    const byName = await bookingService.list({ search: sample.player_name, pageSize: 500 });
    expect(byName.data.some((b) => b.id === sample.id)).toBe(true);
    expect(byName.data.every((b) => b.player_name === sample.player_name || /./.test(b.facilityName))).toBe(true);

    const byRef = await bookingService.list({ search: sample.reference });
    expect(byRef.data.map((b) => b.id)).toContain(sample.id);

    const byPhone = await bookingService.list({ search: sample.playerPhone.replace(/\s/g, ''), pageSize: 500 });
    expect(byPhone.data.map((b) => b.id)).toContain(sample.id);
  });

  it('sorts by amount and by date', async () => {
    const high = (await bookingService.list({ sort: 'amount_desc', pageSize: 50 })).data.map((b) => b.total_amount);
    expect(high).toEqual([...high].sort((a, b) => b - a));
    const oldest = (await bookingService.list({ sort: 'date_asc', pageSize: 50 })).data.map((b) => b.booking_date);
    expect(oldest).toEqual([...oldest].sort());
  });

  it('filters by date range (inclusive)', async () => {
    const sample = (await bookingService.list({ pageSize: 1 })).data[0];
    const result = await bookingService.list({ from: sample.booking_date, to: sample.booking_date, pageSize: 500 });
    expect(result.total).toBeGreaterThan(0);
    expect(result.data.every((b) => b.booking_date === sample.booking_date)).toBe(true);
  });
});

describe('transition rules', () => {
  it('confirms a pending booking and records it in the timeline', async () => {
    const pending = await find({ status: 'pending', paymentStatus: 'pending' }, (b) => !hasTimePassed(b.booking_date, b.start_time));
    const updated = await bookingService.confirm(pending.id);
    expect(updated.status).toBe('confirmed');
    expect(updated.payment.status).toBe('pending'); // confirming a booking never pretends the payment happened
    expect(updated.history.at(-1)?.label).toBe('Confirmed by facility');
  });

  it('refuses to confirm when the payment failed', async () => {
    const failed = await find({ status: 'pending', paymentStatus: 'failed' });
    await expect(bookingService.confirm(failed.id)).rejects.toThrow(/payment .* failed/i);
    expect(getBookingActions(failed).confirm.disabledReason).toMatch(/payment failed/i);
    expect(getBookingActions(failed).cancel.visible).toBe(true); // can still be rejected
  });

  it('refuses to confirm something that is not pending', async () => {
    const confirmed = await find({ status: 'confirmed' });
    await expect(bookingService.confirm(confirmed.id)).rejects.toThrow(/only pending/i);
  });

  it('cancels a paid booking: refunds the payment and frees the slot', async () => {
    const paid = await find({ status: 'confirmed', paymentStatus: 'paid' });
    expect(slotService.getSnapshot().find((s) => s.id === paid.slot_id)?.status).toBe('booked');

    const cancelled = await bookingService.cancel(paid.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.payment.status).toBe('refunded'); // booking and payment status change independently
    expect(cancelled.history.map((e) => e.label)).toEqual(expect.arrayContaining(['Booking cancelled', 'Payment refunded']));
    expect(slotService.getSnapshot().find((s) => s.id === paid.slot_id)?.status).toBe('available');
  });

  it('cannot cancel completed or already-cancelled bookings', async () => {
    const completed = await find({ status: 'completed' });
    await expect(bookingService.cancel(completed.id)).rejects.toThrow(/can’t be cancelled/);
    const cancelled = await find({ status: 'cancelled' });
    await expect(bookingService.cancel(cancelled.id)).rejects.toThrow(/can’t be cancelled/);
  });

  it('reports a 404-style error for an unknown booking', async () => {
    await expect(bookingService.getById('does-not-exist')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('finds the live booking behind a booked slot', async () => {
    const booking = await find({ status: 'confirmed' });
    expect((await bookingService.getBySlotId(booking.slot_id)).id).toBe(booking.id);
  });
});

describe('getBookingActions', () => {
  it('offers the right actions for each state and nothing for finished bookings', async () => {
    const confirmed = await find({ status: 'confirmed' });
    expect(getBookingActions(confirmed)).toMatchObject({ confirm: { visible: false }, cancel: { visible: true, label: 'Cancel booking' } });

    const completed = await find({ status: 'completed' });
    expect(getBookingActions(completed)).toMatchObject({ confirm: { visible: false }, cancel: { visible: false } });

    const cancelled = await find({ status: 'cancelled' });
    expect(getBookingActions(cancelled)).toMatchObject({ confirm: { visible: false }, cancel: { visible: false } });
  });

  it('labels the cancel action "Reject request" for a pending booking', async () => {
    const pending = await find({ status: 'pending' });
    expect(getBookingActions(pending).cancel.label).toBe('Reject request');
  });

  it('disables confirming once the slot has started', async () => {
    const pending = await find({ status: 'pending', paymentStatus: 'pending' });
    const later = new Date(`${pending.booking_date}T23:59:00`);
    later.setDate(later.getDate() + 1);
    expect(getBookingActions(pending, later).confirm.disabledReason).toMatch(/already started/i);
  });
});
