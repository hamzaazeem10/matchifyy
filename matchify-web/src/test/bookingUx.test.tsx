// Booking UX: the calendar file for a booking, and live availability noticing that the picked slot was just taken.
import { describe, expect, it } from 'vitest';
import { bookingIcs } from '@/utils/calendar';

const booking = { id: '42', reference: 'BK-10042', facilityName: 'Arena, Islamabad', courtName: 'Court 1', sportName: 'Futsal', booking_date: '2026-12-20', start_time: '19:00', end_time: '20:30' };

describe('add to calendar (.ics)', () => {
  it('writes a valid event in UTC from Pakistan time, with escaped text', () => {
    const ics = bookingIcs(booking, new Date('2026-12-12T10:00:00Z'));
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261220T140000Z'); // 19:00 PKT = 14:00 UTC
    expect(ics).toContain('DTEND:20261220T153000Z');
    expect(ics).toContain('UID:booking-42@matchify');
    expect(ics).toContain('SUMMARY:Futsal at Arena\\, Islamabad');
    expect(ics).toContain('DESCRIPTION:Matchify booking BK-10042');
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
  });

  it('crosses midnight correctly in UTC for an early-morning slot', () => {
    expect(bookingIcs({ ...booking, start_time: '02:00', end_time: '03:00' })).toContain('DTSTART:20261219T210000Z');
  });
});

import { act, render, screen } from '@testing-library/react';
import { vi, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { SelectStep } from '@/components/booking/SelectStep';
import type { ChosenSlot } from '@/components/booking/BookingSummary';
import { discoveryService } from '@/services/discoveryService';
import type { FacilityDetail } from '@/types';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('live availability', () => {
  it('re-checks every 30 s and says so when the picked slot was just taken', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const court = { id: 'c1', name: 'Court 1', sport: { id: 'sport_futsal', name: 'Futsal' }, surface: 'Turf', isIndoor: true, capacity: 10, pricePerHour: 3000 };
    const slot = { id: 's1', startTime: '18:00', endTime: '19:00', price: 3000 };
    const facility = { id: 'f1', name: 'Arena', courts: [court], rules: { advanceBookingDays: 7, autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24 } } as unknown as FacilityDetail;
    const avail = vi.spyOn(discoveryService, 'getAvailability').mockResolvedValue([{ courtId: 'c1', slots: [slot] }]);
    const onChoose = vi.fn();
    const today = new Date().toLocaleDateString('en-CA'); // local YYYY-MM-DD, as the date strip uses
    // Like BookFlow: the parent holds the chosen slot.
    function Parent() {
      const [chosen, setChosen] = useState<ChosenSlot | null>({ court, date: today, slot } as ChosenSlot);
      return (
        <SelectStep
          facility={facility}
          chosen={chosen}
          initial={{ courtId: 'c1', date: today }}
          onChoose={(c) => {
            onChoose(c);
            setChosen(c);
          }}
          refreshKey={0}
        />
      );
    }
    render(
      <MemoryRouter>
        <Parent />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const calls = avail.mock.calls.length;
    // The picked slot disappears on the next refresh.
    avail.mockResolvedValue([{ courtId: 'c1', slots: [] }]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(avail.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.getByRole('alert').textContent).toMatch(/just taken/);
    expect(onChoose).toHaveBeenLastCalledWith(null); // the stale pick is dropped before payment
  });
});
