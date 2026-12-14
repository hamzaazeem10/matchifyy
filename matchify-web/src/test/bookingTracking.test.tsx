// Booking tracking and check-in codes: the tracker, the player's code and the venue's check-in form.
// The API is mocked; nothing reaches a server.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookingTracker } from '@/components/bookings/BookingTracker';
import { CheckInCode } from '@/components/bookings/CheckInCode';
import { CheckInForm } from '@/components/bookings/CheckInForm';
import { ApiRequestError } from '@/services/api';
import { bookingService } from '@/services/bookingService';
import type { BookingCheckIn, BookingLifecycle, BookingWithDetails } from '@/types';
import { checkInOf, lifecycleOf, normaliseCheckInCode } from '@/utils/bookingLifecycle';

afterEach(() => vi.restoreAllMocks());

const steps = (states: string[], at: (string | null)[] = []) =>
  (['placed', 'confirmed', 'awaiting_check_in', 'checked_in', 'completed'] as const).map((key, i) => ({
    key,
    label: { placed: 'Booking placed', confirmed: 'Booking confirmed', awaiting_check_in: 'Awaiting check-in', checked_in: 'Checked in', completed: 'Booking completed' }[key],
    state: states[i] as 'done',
    at: at[i] ?? null,
  }));

const awaiting: BookingLifecycle = {
  stage: 'awaiting_check_in',
  label: 'Awaiting check-in',
  detail: 'Show your check-in code at the venue. Check-in opens at 5:00 PM.',
  final: false,
  waitingOn: null,
  steps: steps(['done', 'done', 'current', 'upcoming', 'upcoming'], ['2026-12-12T10:00:00Z', '2026-12-12T10:05:00Z', '2026-12-12T10:05:00Z']),
  exception: null,
};

const checkIn = (over: Partial<BookingCheckIn> = {}): BookingCheckIn => ({
  state: 'open', opensAt: '2026-12-14T12:00:00Z', closesAt: '2026-12-14T14:00:00Z', verifiedAt: null, verifiedBy: null, ...over,
});

const booking = (over: Partial<BookingWithDetails> = {}): BookingWithDetails =>
  ({
    id: '42', reference: 'BK-10042', status: 'confirmed', booking_date: '2026-12-14', start_time: '18:00', end_time: '19:00',
    created_at: '2026-12-12T10:00:00Z', player_name: 'Sara Ahmed', courtName: 'Court 1', facilityName: 'Arena',
    payment: { id: 'p1', method: 'cash', status: 'pending', amount: 3000, createdAt: '2026-12-12T10:00:00Z' },
    attendance: 'upcoming', history: [], lifecycle: awaiting, checkIn: checkIn(), ...over,
  }) as BookingWithDetails;

describe('booking tracker', () => {
  it('shows every stage in order, the current one marked, with times', () => {
    render(<BookingTracker lifecycle={awaiting} />);
    const list = screen.getByRole('list', { name: 'Booking progress' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent?.split(' (')[0])).toEqual(['Booking placed', 'Booking confirmed', 'Awaiting check-in', 'Checked in', 'Booking completed']);
    expect(items[2]!.getAttribute('aria-current')).toBe('step');
    expect(items[0]!.querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-12T10:00:00Z');
    expect(items[3]!.querySelector('time')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/Show your check-in code/);
  });

  it('ends at the reached steps with how the booking ended', () => {
    const rejected: BookingLifecycle = {
      ...awaiting, stage: 'rejected', label: 'Rejected', detail: 'The venue declined: Pitch flooded', final: true,
      steps: steps(['done', 'skipped', 'skipped', 'skipped', 'skipped'], ['2026-12-12T10:00:00Z']),
      exception: { key: 'rejected', label: 'Rejected by the venue', at: '2026-12-12T11:00:00Z', by: 'owner', reason: 'Pitch flooded' },
    };
    render(<BookingTracker lifecycle={rejected} />);
    const items = within(screen.getByRole('list', { name: 'Booking progress' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[1]!.textContent).toMatch(/Rejected by the venue/);
    expect(screen.getByRole('status').textContent).toMatch(/Pitch flooded/);
  });
});

describe('player’s check-in code', () => {
  it('waits for the venue to confirm before there is a code', () => {
    render(<CheckInCode checkIn={checkIn({ state: 'awaiting_confirmation' })} reference="BK-10042" />);
    expect(screen.getByText(/appears here once the venue confirms/)).toBeTruthy();
  });

  it('shows the code to show at the venue, and marks it used after check-in', () => {
    const { rerender } = render(<CheckInCode checkIn={checkIn({ state: 'not_open', code: 'AB12-CD34' })} reference="BK-10042" />);
    expect(screen.getByText('AB12-CD34')).toBeTruthy();
    expect(screen.getByText(/Check-in opens at/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Copy check-in code/ })).toBeTruthy();
    rerender(<CheckInCode checkIn={checkIn({ state: 'verified', code: 'AB12-CD34', verifiedAt: '2026-12-14T12:30:00Z', verifiedBy: 'Bilal' })} reference="BK-10042" />);
    expect(screen.getByText(/Used: checked in/)).toBeTruthy();
    expect(screen.getByText(/by Bilal/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull();
  });

  it('shows nothing when the code isn’t the viewer’s to see', () => {
    const { container } = render(<CheckInCode checkIn={checkIn()} reference="BK-10042" />);
    expect(container.textContent).toBe('');
  });
});

describe('venue check-in form', () => {
  it('checks the code length before asking the server', async () => {
    const spy = vi.spyOn(bookingService, 'checkIn');
    render(<CheckInForm booking={booking()} onCheckedIn={() => undefined} />);
    await userEvent.type(screen.getByLabelText('Player’s check-in code'), 'ABC');
    await userEvent.click(screen.getByRole('button', { name: 'Verify & check in' }));
    expect(screen.getByText(/has 8 characters/)).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when a code is refused', async () => {
    vi.spyOn(bookingService, 'checkIn').mockRejectedValue(new ApiRequestError('That code doesn’t match BK-10042. Check it with the player and try again (4 tries left).', 422));
    render(<CheckInForm booking={booking()} onCheckedIn={() => undefined} />);
    await userEvent.type(screen.getByLabelText('Player’s check-in code'), 'abcd-2345');
    await userEvent.click(screen.getByRole('button', { name: 'Verify & check in' }));
    expect(await screen.findByText(/doesn’t match BK-10042/)).toBeTruthy();
  });

  it('checks the player in and hands back the updated booking', async () => {
    const updated = booking({ checkIn: checkIn({ state: 'verified', verifiedAt: '2026-12-14T12:30:00Z' }) });
    const spy = vi.spyOn(bookingService, 'checkIn').mockResolvedValue(updated);
    const done = vi.fn();
    render(<CheckInForm booking={booking()} onCheckedIn={done} />);
    expect(screen.getByText(/Payment not received yet/)).toBeTruthy(); // payment stays separate: a reminder, not a change
    await userEvent.type(screen.getByLabelText('Player’s check-in code'), 'ABCD-2345');
    await userEvent.click(screen.getByRole('button', { name: 'Verify & check in' }));
    expect(spy).toHaveBeenCalledWith('42', 'ABCD-2345');
    expect(done).toHaveBeenCalledWith(updated);
  });

  it('says when the booking can’t be checked in yet, or any more', () => {
    const { rerender } = render(<CheckInForm booking={booking({ status: 'pending', checkIn: checkIn({ state: 'awaiting_confirmation' }) })} onCheckedIn={() => undefined} />);
    expect(screen.getByText(/Confirm this booking first/)).toBeTruthy();
    rerender(<CheckInForm booking={booking({ checkIn: checkIn({ state: 'verified', verifiedAt: '2026-12-14T12:30:00Z' }) })} onCheckedIn={() => undefined} />);
    expect(screen.getByText(/The code has been used/)).toBeTruthy();
    rerender(<CheckInForm booking={booking({ checkIn: checkIn({ lockedUntil: '2026-12-14T13:00:00Z', attemptsLeft: 0 }) })} onCheckedIn={() => undefined} />);
    expect(screen.getByText(/Too many wrong codes/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Verify & check in' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('demo data', () => {
  it('works out the tracker for bookings without one from the server', () => {
    const b = booking({ lifecycle: undefined, checkIn: undefined, status: 'pending', payment: { id: 'p', method: 'bank_transfer', status: 'pending', amount: 1, createdAt: '' } });
    expect(lifecycleOf(b)).toMatchObject({ stage: 'placed', waitingOn: 'payment' });
    expect(checkInOf(b).state).toBe('awaiting_confirmation');
    expect(lifecycleOf(booking({ lifecycle: undefined, status: 'completed', attendance: 'absent' })).stage).toBe('no_show');
    expect(normaliseCheckInCode(' ab0o-il1z ')).toBe('AB00111Z');
  });
});
