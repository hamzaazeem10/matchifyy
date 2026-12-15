import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, signInAs } from '@/test/renderApp';
import { walletService, postMockWallet } from '@/services/walletService';
import { getBookingActions } from '@/utils/bookingActions';
import { getNavSections } from '@/utils/navigation';
import type { BookingWithDetails } from '@/types';

const WAIT = { timeout: 8000 };
let n = 0;
const key = () => `wallet-test-${++n}`;

describe('walletService (demo)', () => {
  it('tops up once per key and validates amounts', async () => {
    const id = 'wallet-user-a';
    const k = key();
    expect((await walletService.topUp(id, 1000, k)).balance).toBe(1000);
    expect((await walletService.topUp(id, 1000, k)).balance).toBe(1000); // retried: no second credit
    await expect(walletService.topUp(id, 50, key())).rejects.toThrow(/smallest amount is PKR 100/);
    await expect(walletService.topUp(id, 60_000, key())).rejects.toThrow(/largest amount/);
    await expect(walletService.topUp(id, 10.5, key())).rejects.toThrow(/whole rupees/);
    await expect(walletService.topUp('someone-else', 1000, k)).rejects.toThrow(/refresh/);
  });

  it('never goes below zero, with a booking-specific message', async () => {
    const id = 'wallet-user-b';
    await walletService.topUp(id, 1000, key());
    expect(() => postMockWallet(id, -1500, 'booking_payment', key(), 'x')).toThrow('Your wallet balance (PKR 1,000) is not enough for this booking. Top up PKR 500 or choose another payment method.');
    await expect(walletService.withdraw(id, 2000, key())).rejects.toThrow(/Not enough wallet balance/);
    const done = await walletService.withdraw(id, 400, key());
    expect(done.balance).toBe(600);
    const list = await walletService.transactions(id);
    expect(list.data.map((t) => t.type)).toEqual(['payout', 'topup']);
    expect(list.data[0]).toMatchObject({ amount: -400, balanceAfter: 600 });
  });
});

describe('no wallet in the app', () => {
  it('is in nobody’s menu: players pay the venue owner directly', () => {
    for (const role of ['player', 'team_captain', 'ground_owner', 'facility_staff', 'admin'] as const) {
      expect(getNavSections(role).some((s) => s.items.some((i) => i.path === '/wallet'))).toBe(false);
    }
  });

  it('has no page any more', async () => {
    signInAs('player');
    renderApp('/wallet');
    expect(await screen.findByRole('heading', { name: 'Out of bounds' }, WAIT)).toBeTruthy(); // the Not Found page
  });
});

describe('mark as paid action', () => {
  const base = {
    status: 'confirmed',
    booking_date: '2099-01-01',
    start_time: '10:00',
    end_time: '11:00',
    payment: { id: 'p', method: 'cash', status: 'pending', amount: 1000, createdAt: '' },
  } as unknown as BookingWithDetails;

  it('is offered for unpaid cash bookings only: a bank transfer is verified under Payment instead', () => {
    expect(getBookingActions(base).markPaid).toMatchObject({ visible: true, label: 'Mark cash as received' });
    const transfer = getBookingActions({ ...base, status: 'pending', payment: { ...base.payment, method: 'bank_transfer' } });
    expect(transfer.markPaid.visible).toBe(false);
    expect(transfer.confirm.disabledReason).toMatch(/approve the transfer under Payment/);
    expect(getBookingActions({ ...base, payment: { ...base.payment, method: 'wallet' } }).markPaid.visible).toBe(false);
    expect(getBookingActions({ ...base, payment: { ...base.payment, status: 'paid' } }).markPaid.visible).toBe(false);
    expect(getBookingActions({ ...base, status: 'cancelled', payment: { ...base.payment, status: 'void' } }).markPaid.visible).toBe(false);
    expect(getBookingActions({ ...base, status: 'completed' }).markPaid.visible).toBe(true);
  });
});

describe('attendance action', () => {
  const at = (date: string, start: string, end: string, status = 'completed') =>
    ({ status, booking_date: date, start_time: start, end_time: end, payment: { status: 'paid', method: 'wallet' } }) as unknown as BookingWithDetails;
  const now = new Date(2026, 11, 10, 12, 0);

  it('opens when the session starts and closes 7 days after it ends', async () => {
    const { getAttendanceAction } = await import('@/utils/bookingActions');
    expect(getAttendanceAction(at('2026-12-10', '13:00', '14:00', 'confirmed'), now)).toEqual({ visible: true, disabledReason: 'You can record attendance once the session starts.' });
    expect(getAttendanceAction(at('2026-12-10', '11:30', '12:30', 'confirmed'), now)).toEqual({ visible: true });
    expect(getAttendanceAction(at('2026-12-04', '18:00', '19:00'), now)).toEqual({ visible: true });
    expect(getAttendanceAction(at('2026-12-02', '18:00', '19:00'), now).disabledReason).toMatch(/up to 7 days/);
    expect(getAttendanceAction(at('2026-12-10', '09:00', '10:00', 'pending'), now).visible).toBe(false);
    expect(getAttendanceAction(at('2026-12-09', '09:00', '10:00', 'cancelled'), now).visible).toBe(false);
  });

  it('demo service records attendance on a played booking', async () => {
    const { bookingService } = await import('@/services/bookingService');
    const done = (await bookingService.list({ status: 'completed', pageSize: 1 })).data[0];
    const updated = await bookingService.markAttendance(done.id, done.attendance === 'absent' ? 'present' : 'absent');
    expect(updated.attendance).toBe(done.attendance === 'absent' ? 'present' : 'absent');
    expect(updated.history.at(-1)?.label).toMatch(/Marked/);
  });
});
