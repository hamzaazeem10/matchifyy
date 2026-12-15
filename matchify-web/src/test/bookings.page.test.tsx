import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { bookingService } from '@/services/bookingService';
import { slotService } from '@/services/slotService';
import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails } from '@/types';

const WAIT = { timeout: 6000 };

async function pick(query: Parameters<typeof bookingService.list>[0], filter: (b: BookingWithDetails) => boolean = () => true) {
  const found = (await bookingService.list({ pageSize: 500, ...query })).data.find(filter);
  expect(found, 'seed data should contain a matching booking').toBeTruthy();
  return found as BookingWithDetails;
}

async function openBookings(path = '/bookings') {
  signInAs('ground_owner');
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Bookings' }, WAIT)).toBeTruthy();
}

const drawer = () => screen.getByRole('dialog', { name: /^Booking BK-/ });

describe('Bookings list', () => {
  it('shows status tabs with counts and a paginated list', async () => {
    await openBookings();
    expect((await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT)).length).toBeGreaterThanOrEqual(10);
    expect(screen.getByRole('tab', { name: /^All/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/Showing/).textContent).toMatch(/Showing 1–10 of \d+ bookings/);
  });

  it('switches tab and the total matches that tab’s count', async () => {
    const user = userEvent.setup();
    await openBookings();
    await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT);
    const tab = screen.getByRole('tab', { name: /^Pending/ });
    const count = Number(tab.textContent?.replace(/\D/g, ''));
    await user.click(tab);
    await waitFor(() => expect(screen.getByText(/Showing/).textContent).toMatch(new RegExp(`of ${count} bookings`)), WAIT);
  });

  it('searches by player name', async () => {
    const user = userEvent.setup();
    await openBookings();
    await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT);
    const before = Number(screen.getByText(/Showing/).textContent?.match(/of (\d+)/)?.[1]);
    await user.type(screen.getByRole('searchbox', { name: 'Search bookings' }), 'Bilal Ahmed');
    await waitFor(() => {
      const after = Number(screen.getByText(/Showing/).textContent?.match(/of (\d+)/)?.[1]);
      expect(after).toBeLessThan(before);
    }, WAIT);
  });

  it('shows a helpful empty state when nothing matches', async () => {
    const user = userEvent.setup();
    await openBookings();
    await user.type(await screen.findByRole('searchbox', { name: 'Search bookings' }), 'zzzz-no-such-player');
    expect(await screen.findByText('No bookings match these filters', {}, WAIT)).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
    expect((await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT)).length).toBeGreaterThan(0);
  });

  it('keeps the selected tab when a booking is opened and closed', async () => {
    const user = userEvent.setup();
    await openBookings();
    await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT);
    await user.click(screen.getByRole('tab', { name: /^Confirmed/ }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Confirmed/ }).getAttribute('aria-selected')).toBe('true'));
    // Wait for the confirmed list itself: clicking a row of the list being replaced would click a detached button.
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull(), WAIT);
    await user.click((await screen.findAllByRole('button', { name: /^Open booking BK-/ }, WAIT))[0]);
    await screen.findByRole('dialog', { name: /^Booking BK-/ }, WAIT);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Booking BK-/ })).toBeNull());
    expect(screen.getByRole('tab', { name: /^Confirmed/ }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('Booking details', () => {
  it('opens from a deep link and shows booking and payment status separately', async () => {
    const booking = await pick({ status: 'confirmed', paymentStatus: 'paid' });
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);
    ['Player', 'Booking', 'Payment', 'Attendance', 'Timeline'].forEach((section) => {
      expect(within(d).getByRole('heading', { name: section })).toBeTruthy();
    });
    expect(within(d).getByText('Confirmed')).toBeTruthy(); // booking status
    expect(within(d).getByText('Paid')).toBeTruthy(); // payment status, shown separately from the booking status
  });

  it('shows a clear message for an unknown booking', async () => {
    await openBookings('/bookings/not-a-real-booking');
    expect(await screen.findByText('Booking not found', {}, WAIT)).toBeTruthy();
  });

  it('offers no actions on a completed booking', async () => {
    const booking = await pick({ status: 'completed' });
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);
    expect(within(d).queryByRole('button', { name: /confirm booking|cancel booking|reject request/i })).toBeNull();
    expect(within(d).getByText(/can’t be changed/i)).toBeTruthy();
  });

  it('explains why a booking with a failed payment can’t be confirmed', async () => {
    const booking = await pick({ status: 'pending', paymentStatus: 'failed' });
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);
    expect(within(d).getByRole('button', { name: 'Confirm booking' }).hasAttribute('disabled')).toBe(true);
    expect(within(d).getByText(/can only be rejected/i)).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Reject request' }).hasAttribute('disabled')).toBe(false);
  });
});

describe('Booking actions', () => {
  it('confirms a pending booking after an explicit confirmation step', async () => {
    const user = userEvent.setup();
    const booking = await pick({ status: 'pending', paymentStatus: 'pending' }, (b) => !hasTimePassed(b.booking_date, b.start_time));
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);

    await user.click(within(d).getByRole('button', { name: 'Confirm booking' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Confirm this booking?' });
    expect(within(confirmDialog).getByText(new RegExp(booking.player_name))).toBeTruthy();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByText('Booking confirmed', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(within(drawer()).getByText('Confirmed')).toBeTruthy(), WAIT);
    expect(within(drawer()).getByText('Payment Pending')).toBeTruthy(); // payment is untouched
  });

  it('cancels a paid booking, refunds it and releases the slot', async () => {
    const user = userEvent.setup();
    const booking = await pick({ status: 'confirmed', paymentStatus: 'paid' });
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);

    await user.click(within(d).getByRole('button', { name: 'Cancel booking' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Cancel this booking' });
    expect(within(confirmDialog).getByText(/will be refunded/i)).toBeTruthy(); // consequence is spelled out
    // The player is told why: a reason is required.
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel booking' }));
    expect(await within(confirmDialog).findByText(/Give a reason/)).toBeTruthy();
    await user.type(within(confirmDialog).getByLabelText('Reason for the player'), 'Court closed for repairs');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel booking' }));

    expect(await screen.findByText('Booking cancelled', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(within(drawer()).getByText('Refunded')).toBeTruthy(), WAIT);
    expect(slotService.getSnapshot().find((s) => s.id === booking.slot_id)?.status).toBe('available');
    expect((await bookingService.getById(booking.id)).cancellationReason).toBe('Court closed for repairs');
  });

  it('lets the owner back out of a cancellation without changing anything', async () => {
    const user = userEvent.setup();
    const booking = await pick({ status: 'confirmed', paymentStatus: 'paid' });
    await openBookings(`/bookings/${booking.id}`);
    const d = await screen.findByRole('dialog', { name: `Booking ${booking.reference}` }, WAIT);
    await user.click(within(d).getByRole('button', { name: 'Cancel booking' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Cancel this booking' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    expect((await bookingService.getById(booking.id)).status).toBe('confirmed');
  });
});

describe('Cross-module and access', () => {
  it('opens the booking behind a booked slot from the Slots page', async () => {
    const user = userEvent.setup();
    signInAs('ground_owner');
    renderApp('/slots');
    const chip = (await screen.findAllByRole('button', { name: /, Booked,/ }, WAIT))[0];
    await user.click(chip);
    await user.click(await screen.findByRole('button', { name: 'View booking' }));
    expect(await screen.findByRole('dialog', { name: /^Booking BK-/ }, WAIT)).toBeTruthy();
  });

  it('blocks a Player from the Bookings page', async () => {
    signInAs('player');
    renderApp('/bookings');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});
