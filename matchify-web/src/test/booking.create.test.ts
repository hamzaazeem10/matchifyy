import { describe, expect, it } from 'vitest';
import { bookingService } from '@/services/bookingService';
import { discoveryService } from '@/services/discoveryService';
import { paymentService } from '@/services/paymentService';
import { dashboardService } from '@/services/dashboardService';
import { notificationService } from '@/services/notificationService';
import { settingsService } from '@/services/settingsService';
import { slotService } from '@/services/slotService';
import { analyticsService } from '@/services/analyticsService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { formatCardNumber, formatExpiry, isValidCardNumber, isValidCvc, isValidExpiry } from '@/utils/card';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type { BookingSettings, CardDetails, PaymentMethod } from '@/types';

const player = DEMO_ACCOUNTS.player;
const captain = DEMO_ACCOUNTS.team_captain;
const owner = DEMO_ACCOUNTS.ground_owner;

const GOOD_CARD: CardDetails = { number: '4242 4242 4242 4242', name: 'Ahmed Khan', expiry: '12/99', cvc: '123' };
let counter = 0;
const key = () => `test-attempt-${++counter}`;

/** The next open slot at Green Valley Arena two days from now (one more is taken each time it's used). */
async function openSlot(daysAhead = 2) {
  const date = addDaysISO(todayISO(), daysAhead);
  const slot = (await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots)[0];
  expect(slot, 'expected an open slot').toBeTruthy();
  return { id: slot.id, date };
}

const book = (slotId: string, method: PaymentMethod = 'card', who = player, card: CardDetails | undefined = method === 'card' ? GOOD_CARD : undefined) =>
  bookingService.createBooking(who, { slotId, method, card, idempotencyKey: key() });

async function withRules<T>(patch: Partial<BookingSettings>, run: () => Promise<T>): Promise<T> {
  const original = await settingsService.getBookingSettings(owner);
  await settingsService.saveBookingSettings(owner, { ...original, ...patch });
  try {
    return await run();
  } finally {
    await settingsService.saveBookingSettings(owner, original);
  }
}

describe('card helpers', () => {
  it('validates card numbers (Luhn), expiry and CVC', () => {
    expect(isValidCardNumber('4242 4242 4242 4242')).toBe(true);
    expect(isValidCardNumber('4242 4242 4242 4241')).toBe(false);
    expect(isValidCardNumber('1234')).toBe(false);
    expect(isValidExpiry('12/99')).toBe(true);
    expect(isValidExpiry('01/20')).toBe(false);
    expect(isValidExpiry('13/30')).toBe(false);
    expect(isValidExpiry('1/30')).toBe(false);
    expect(isValidExpiry('03/26', new Date(2026, 2, 15))).toBe(true); // valid through the end of the month
    expect(isValidExpiry('02/26', new Date(2026, 2, 15))).toBe(false);
    expect(isValidCvc('123')).toBe(true);
    expect(isValidCvc('12')).toBe(false);
  });

  it('formats input as the player types', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(formatExpiry('1228')).toBe('12/28');
    expect(formatExpiry('1')).toBe('1');
  });
});

describe('creating a booking', () => {
  it('books the slot, charges the card, and shows up everywhere the owner looks', async () => {
    const slot = await openSlot();
    const { booking, outcome } = await book(slot.id);

    expect(outcome).toBe('awaiting_owner'); // owner confirms manually by default
    expect(booking).toMatchObject({ status: 'pending', player_id: player.id, player_name: player.full_name, slot_id: slot.id });
    expect(booking.payment).toMatchObject({ status: 'paid', method: 'card', amount: booking.total_amount });
    expect(booking.payment.transactionRef).toMatch(/^TXN-\d{6}$/);
    expect(JSON.stringify(booking)).not.toContain('4242'); // card details are never kept

    // Slots: taken. Discover: no longer offered. Bookings/Payments: visible to the owner.
    expect(slotService.getSnapshot().find((s) => s.id === slot.id)?.status).toBe('booked');
    const stillOffered = (await discoveryService.getAvailability('grd_001', slot.date)).some((c) => c.slots.some((s) => s.id === slot.id));
    expect(stillOffered).toBe(false);
    expect((await bookingService.list({ search: booking.reference })).data.map((b) => b.id)).toContain(booking.id);
    expect((await paymentService.getById(booking.payment.id)).status).toBe('paid');
    expect((await bookingService.listForPlayer(player)).map((b) => b.id)).toContain(booking.id);
  });

  it('tells both sides, with a link to the booking', async () => {
    const slot = await openSlot();
    const { booking } = await book(slot.id);
    const ownerNotes = await notificationService.getAll('ground_owner');
    expect(ownerNotes[0]).toMatchObject({ title: 'New booking received', actionPath: `/bookings/${booking.id}`, read: false });
    expect(ownerNotes[0].message).toContain(player.full_name);
    expect((await notificationService.getAll('player'))[0]).toMatchObject({ title: 'Booking requested', actionPath: '/my-bookings' });
  });

  it('confirms instantly when the owner has turned on auto-confirm', async () => {
    await withRules({ autoConfirm: true }, async () => {
      const { booking, outcome } = await book((await openSlot()).id);
      expect(outcome).toBe('confirmed');
      expect(booking.status).toBe('confirmed');
      expect(booking.history.map((e) => e.label)).toContain('Confirmed automatically');
      expect((await notificationService.getAll('player'))[0].title).toBe('Booking confirmed');
    });
  });

  it('bank transfer waits for the money, and never claims it was paid', async () => {
    const { booking, outcome } = await book((await openSlot()).id, 'bank_transfer');
    expect(outcome).toBe('awaiting_payment');
    expect(booking.status).toBe('pending');
    expect(booking.payment).toMatchObject({ status: 'pending', method: 'bank_transfer' });
    expect(booking.payment.transactionRef).toBeUndefined();
  });

  it('allows paying at the venue unless the owner needs payment up front', async () => {
    const venue = await book((await openSlot()).id, 'cash');
    expect(venue.booking.payment).toMatchObject({ method: 'cash', status: 'pending' });

    await withRules({ requireAdvancePayment: true }, async () => {
      await expect(book((await openSlot()).id, 'cash')).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/up front/) });
    });
  });
});

describe('when something goes wrong, nothing is booked', () => {
  it('a declined card leaves the slot untouched and the player free to try again', async () => {
    const slot = await openSlot();
    const before = (await bookingService.list({ pageSize: 1 })).counts.all;

    await expect(book(slot.id, 'card', player, { ...GOOD_CARD, number: '4000 0000 0000 0002' })).rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/declined/i) });
    await expect(book(slot.id, 'card', player, { ...GOOD_CARD, number: '4000 0000 0000 9995' })).rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/insufficient funds/i) });

    expect(slotService.getSnapshot().find((s) => s.id === slot.id)?.status).toBe('available');
    expect((await bookingService.list({ pageSize: 1 })).counts.all).toBe(before);
    expect((await book(slot.id)).booking.slot_id).toBe(slot.id); // a good card then works
  });

  it('rejects card details that are missing or malformed', async () => {
    const slot = await openSlot();
    await expect(bookingService.createBooking(player, { slotId: slot.id, method: 'card', idempotencyKey: key() })).rejects.toMatchObject({ statusCode: 422 });
    await expect(book(slot.id, 'card', player, { ...GOOD_CARD, number: '4242 4242 4242 4241' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(book(slot.id, 'card', player, { ...GOOD_CARD, expiry: '01/20' })).rejects.toMatchObject({ statusCode: 422 });
    expect(slotService.getSnapshot().find((s) => s.id === slot.id)?.status).toBe('available');
  });

  it('two players racing for the same slot: exactly one wins, the other is told clearly', async () => {
    const slot = await openSlot();
    const results = await Promise.allSettled([book(slot.id, 'card', player), book(slot.id, 'card', captain)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ statusCode: 409, message: expect.stringMatching(/just booked by someone else/) });
    expect((await bookingService.list({ pageSize: 500, status: 'pending' })).data.filter((b) => b.slot_id === slot.id)).toHaveLength(1);
  });

  it('a repeated request (double-click, retry) returns the same booking instead of booking twice', async () => {
    const slot = await openSlot();
    const idempotencyKey = key();
    const first = await bookingService.createBooking(player, { slotId: slot.id, method: 'card', card: GOOD_CARD, idempotencyKey });
    const again = await bookingService.createBooking(player, { slotId: slot.id, method: 'card', card: GOOD_CARD, idempotencyKey });
    expect(again.booking.id).toBe(first.booking.id);
    expect((await bookingService.list({ pageSize: 500 })).data.filter((b) => b.slot_id === slot.id && b.status !== 'cancelled')).toHaveLength(1);
  });

  it('refuses slots that are blocked, already started, or too far ahead for this facility', async () => {
    const blocked = await openSlot();
    await slotService.setStatus(blocked.id, 'blocked');
    await expect(book(blocked.id)).rejects.toMatchObject({ statusCode: 409 });
    await slotService.setStatus(blocked.id, 'available');

    const started = slotService.getSnapshot().find((s) => s.status === 'available' && hasTimePassed(s.date, s.start_time));
    expect(started).toBeTruthy();
    await expect(book(started?.id as string)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already started/) });

    // A slot ten days out is fine under the default 30-day window, but not for an owner who allows only 7.
    const far = await slotService.create({ courtId: 'crt_001', date: addDaysISO(todayISO(), 10), startTime: '10:00', endTime: '11:00', price: '3000' });
    await withRules({ advanceBookingDays: 7 }, async () => {
      await expect(book(far.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/up to 7 days ahead/) });
    });
    expect((await book(far.id)).booking.slot_id).toBe(far.id);
  });

  it('says so when the slot no longer exists', async () => {
    await expect(book('slt_missing')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('cancelling as the player', () => {
  it('refunds a paid booking, frees the slot, and tells the owner', async () => {
    const slot = await openSlot(4); // far enough ahead to be inside the 24h free-cancellation window
    const { booking } = await book(slot.id);

    const cancelled = await bookingService.cancelByPlayer(player, booking.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.payment.status).toBe('refunded');
    expect(slotService.getSnapshot().find((s) => s.id === slot.id)?.status).toBe('available');
    const note = (await notificationService.getAll('ground_owner'))[0];
    expect(note.title).toBe('Booking cancelled');
    expect(note.message).toContain(player.full_name);
  });

  it('only lets players cancel their own bookings', async () => {
    const { booking } = await book((await openSlot(4)).id, 'card', player);
    await expect(bookingService.cancelByPlayer(captain, booking.id)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('respects the free-cancellation window, and explains it', async () => {
    const { booking } = await book((await openSlot(1)).id); // tomorrow: always less than 48 hours away
    await withRules({ freeCancellationHours: 48 }, async () => {
      await expect(bookingService.cancelByPlayer(player, booking.id)).rejects.toThrow(/Free cancellation ended 48 hours before/);
    });
  });

  it('treats "0 hours" as no free cancellation at all, matching the label in the owner’s settings', async () => {
    const { booking } = await book((await openSlot(4)).id); // far ahead, so only the policy can stop it
    await withRules({ freeCancellationHours: 0 }, async () => {
      await expect(bookingService.cancelByPlayer(player, booking.id)).rejects.toThrow(/doesn’t offer free cancellation/);
    });
    expect((await bookingService.getById(booking.id)).status).toBe('pending'); // untouched
  });

  it('cannot cancel a booking that is already finished', async () => {
    const done = (await bookingService.listForPlayer(player)).find((b) => b.status === 'completed');
    expect(done).toBeTruthy();
    await expect(bookingService.cancelByPlayer(player, done?.id as string)).rejects.toThrow(/can’t be cancelled/);
  });
});

describe('the owner’s response reaches the player', () => {
  it('notifies the player when the owner confirms or cancels an app booking', async () => {
    const a = await book((await openSlot(5)).id);
    await bookingService.confirm(a.booking.id);
    expect((await notificationService.getAll('player'))[0]).toMatchObject({ title: 'Booking confirmed' });

    const b = await book((await openSlot(5)).id);
    await bookingService.cancel(b.booking.id);
    const note = (await notificationService.getAll('player'))[0];
    expect(note.title).toBe('Booking cancelled');
    expect(note.message).toMatch(/refunded/);
  });
});

describe('player history', () => {
  it('gives the demo player seeded history that is all their own', async () => {
    const mine = await bookingService.listForPlayer(player);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((b) => b.player_id === player.id)).toBe(true);
    const dates = mine.map((b) => `${b.booking_date}${b.start_time}`);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe('the whole journey: owner creates a slot, a player books it, the owner sees everything', () => {
  it('flows through Slots, Discover, Bookings, Payments, Analytics, Dashboard and notifications', async () => {
    // 1. Owner creates a slot.
    const date = addDaysISO(todayISO(), 12);
    const slot = await slotService.create({ courtId: 'crt_001', date, startTime: '06:00', endTime: '07:00', price: '3500' });

    // 2. It is on offer to players.
    expect((await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots).map((s) => s.id)).toContain(slot.id);

    const before = {
      pending: (await dashboardService.getOwnerDashboard()).stats.pendingRequests,
      analytics: (await analyticsService.getReport({ from: date, to: date })).kpis.totalBookings,
      pendingPayments: (await paymentService.getSummary()).pendingAmount,
    };

    // 3. A player books and pays.
    const { booking, outcome } = await book(slot.id);
    expect(outcome).toBe('awaiting_owner');

    // 4. The owner sees it everywhere: booking, payment, request count, analytics, activity, notification.
    expect((await bookingService.getById(booking.id)).status).toBe('pending');
    expect((await paymentService.list({ search: booking.payment.transactionRef, pageSize: 5 })).data[0]).toMatchObject({ bookingId: booking.id, status: 'paid', amount: 3500 });
    const afterDash = await dashboardService.getOwnerDashboard();
    expect(afterDash.stats.pendingRequests).toBe(before.pending + 1);
    expect(afterDash.recentActivity.some((a) => a.description.includes(player.full_name) && a.type === 'booking_created')).toBe(true);
    expect((await analyticsService.getReport({ from: date, to: date })).kpis.totalBookings).toBe(before.analytics + 1);
    expect((await paymentService.getSummary()).pendingAmount).toBe(before.pendingPayments); // it was paid, so nothing new is owed

    // 5. Owner confirms: the request count drops and the player is told.
    await bookingService.confirm(booking.id);
    expect((await dashboardService.getOwnerDashboard()).stats.pendingRequests).toBe(before.pending);
    expect((await notificationService.getAll('player'))[0].title).toBe('Booking confirmed');

    // 6. Owner cancels: the player is refunded and the slot is offered again.
    const cancelled = await bookingService.cancel(booking.id);
    expect(cancelled.payment.status).toBe('refunded');
    expect((await discoveryService.getAvailability('grd_001', date)).flatMap((c) => c.slots).map((s) => s.id)).toContain(slot.id);
  });
});
