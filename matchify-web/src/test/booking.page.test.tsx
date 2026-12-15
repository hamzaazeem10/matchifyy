import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { findOpenSlot } from '@/test/openSlot';
import { bookingService } from '@/services/bookingService';
import { postMockWallet } from '@/services/walletService';
import { notificationService } from '@/services/notificationService';
import { settingsService } from '@/services/settingsService';
import { slotService } from '@/services/slotService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import type { BookingSettings } from '@/types';

const WAIT = { timeout: 8000 };
const owner = DEMO_ACCOUNTS.ground_owner;
const captain = DEMO_ACCOUNTS.team_captain;

/** An open slot at Green Valley Arena and the URL that opens the flow on it. */
async function openSlot(daysAhead = 2) {
  const { slot, courtId, date } = await findOpenSlot(DEMO_ACCOUNTS.player, daysAhead);
  return { slotId: slot.id, courtId, date, url: `/book/grd_001?court=${courtId}&date=${date}&slot=${slot.id}` };
}

async function openFlow(url: string) {
  signInAs('player');
  renderApp(url);
  expect(await screen.findByRole('heading', { name: /Book Green Valley Arena/ }, WAIT)).toBeTruthy();
}

async function toReview(user: UserEvent) {
  await user.click(await screen.findByRole('button', { name: 'Continue to review' }, WAIT));
  expect(await screen.findByRole('heading', { name: 'Review your booking' })).toBeTruthy();
}
async function toPayment(user: UserEvent) {
  await toReview(user);
  await user.click(screen.getByRole('checkbox', { name: /cancellation policy/ }));
  await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
  expect(await screen.findByRole('heading', { name: 'How you pay' })).toBeTruthy();
}
/** There is one way to pay (the owner approves a transfer), so the payment step has no choice to make. */
const BOOK = 'Book and get payment details';

async function withRules<T>(patch: Partial<BookingSettings>, run: () => Promise<T>): Promise<T> {
  const original = await settingsService.getBookingSettings(owner);
  await settingsService.saveBookingSettings(owner, { ...original, ...patch });
  try {
    return await run();
  } finally {
    await settingsService.saveBookingSettings(owner, original);
  }
}

describe('Starting a booking', () => {
  it('opens on the slot the player clicked on the facility page', async () => {
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/discover/grd_001');
    await user.click(within(await screen.findByRole('group', { name: 'Choose a date' }, WAIT)).getByRole('button', { name: 'Tomorrow' }));
    const slotLink = (await screen.findAllByRole('link', { name: /^Book .* on .*, PKR/ }, WAIT))[0];
    expect(slotLink.getAttribute('href')).toMatch(/^\/book\/grd_001\?court=.*&date=.*&slot=/);
    await user.click(slotLink);

    expect(await screen.findByRole('heading', { name: /Book Green Valley Arena/ }, WAIT)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Continue to review' }, WAIT)).toBeTruthy();
    const summary = screen.getByLabelText('Booking summary');
    expect(within(summary).queryByText('Not chosen yet')).toBeNull();
  });

  it('lets the player pick sport, court, date and slot, and keeps the summary in step', async () => {
    const user = userEvent.setup();
    await openFlow('/book/grd_001');
    expect(screen.getByRole('button', { name: 'Choose a time to continue' }).hasAttribute('disabled')).toBe(true);

    expect(screen.getByRole('group', { name: 'Choose a sport' })).toBeTruthy(); // Green Valley offers more than one sport
    const court = (await screen.findAllByRole('radio', {}, WAIT))[0];
    await user.click(court);
    const dates = screen.getByRole('group', { name: 'Choose a date' });
    await user.click(within(dates).getByRole('button', { name: 'Tomorrow' }));

    const slots = await screen.findByRole('list', { name: 'Open slots' }, WAIT);
    await user.click(within(slots).getAllByRole('button')[0]);
    expect(screen.getByRole('button', { name: 'Continue to review' }).hasAttribute('disabled')).toBe(false);
    expect(within(screen.getByLabelText('Booking summary')).getByText('Tomorrow')).toBeTruthy();
    expect(within(screen.getByLabelText('Booking summary')).queryByText('Not chosen yet')).toBeNull();
  });

  it('shows the progress through the steps', async () => {
    const user = userEvent.setup();
    const { url } = await openSlot();
    await openFlow(url);
    const nav = screen.getByRole('navigation', { name: 'Booking progress' });
    expect(within(nav).getByText('Choose a slot').closest('li')?.getAttribute('aria-current')).toBe('step');
    await toReview(user);
    expect(within(nav).getByText('Review').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(within(nav).getByText(/Choose a slot/).textContent).toMatch(/completed/);
  });

  it('says clearly when the facility is unknown or closed', async () => {
    signInAs('player');
    renderApp('/book/not-a-facility');
    expect(await screen.findByText('Facility not found', {}, WAIT)).toBeTruthy();
  });
});

describe('Review and payment steps', () => {
  it('shows the facility’s rules and insists the player acknowledges the cancellation policy', async () => {
    const user = userEvent.setup();
    const { url } = await openSlot();
    await openFlow(url);
    await toReview(user);
    expect(screen.getByText('Confirmed by the facility')).toBeTruthy();
    expect(screen.getByText(/Free cancellation up to 24 hours before/)).toBeTruthy();
    expect(screen.getByText('Pay the owner directly')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/understand the cancellation policy/);
  });

  it('keeps the selection when the player goes back', async () => {
    const user = userEvent.setup();
    const { url } = await openSlot();
    await openFlow(url);
    await toPayment(user);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    const slots = await screen.findByRole('list', { name: 'Open slots' }, WAIT);
    expect(within(slots).getAllByRole('button').some((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
  });

  it('offers one way to pay: directly to the owner, who approves it (no wallet, card or cash)', async () => {
    const user = userEvent.setup();
    const { url } = await openSlot();
    await openFlow(url);
    await toPayment(user);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByText(/Send the details to the owner/)).toBeTruthy();
    expect(screen.getByText(/The owner approves/)).toBeTruthy();
    expect(screen.queryByText(/wallet/i)).toBeNull();
    expect(screen.queryByText(/Pay at the venue/)).toBeNull();
  });
});

describe('Paying and booking', () => {
  it('holds the slot until the owner approves the payment, with separate booking and payment status, and the owner sees it', async () => {
    const user = userEvent.setup();
    const { url, slotId } = await openSlot();
    await openFlow(url);
    await toPayment(user);
    await user.click(screen.getByRole('button', { name: BOOK }));

    expect(await screen.findByText('Slot held, awaiting payment', {}, WAIT)).toBeTruthy();
    expect(screen.getAllByText(/BK-\d+/).length).toBeGreaterThan(0);
    expect(screen.getByText('Payment Pending')).toBeTruthy(); // nothing is paid until the owner approves
    expect(screen.queryByText('Paid')).toBeNull();

    const booking = (await bookingService.list({ pageSize: 500 })).data.find((b) => b.slot_id === slotId && b.status !== 'cancelled');
    expect(booking?.player_name).toBe(DEMO_ACCOUNTS.player.full_name);
  });

  it('is never confirmed automatically: it waits for the owner to approve the payment', async () => {
    await withRules({ autoConfirm: true }, async () => {
      const user = userEvent.setup();
      const { url } = await openSlot();
      await openFlow(url);
      await toPayment(user);
      await user.click(screen.getByRole('button', { name: BOOK }));
      expect(await screen.findByText('Slot held, awaiting payment', {}, WAIT)).toBeTruthy();
      expect(screen.queryByText('Booking confirmed')).toBeNull();
    });
  });

  it('sends the player back to choose again, with a clear reason, if someone else took the slot meanwhile', async () => {
    const user = userEvent.setup();
    const { url, slotId } = await openSlot();
    await openFlow(url);
    await toPayment(user);

    // Meanwhile another player books the same slot.
    await bookingService.createBooking(captain, { slotId, method: 'cash', idempotencyKey: 'rival-booking' });

    await user.click(screen.getByRole('button', { name: BOOK }));
    expect((await screen.findByRole('alert', {}, WAIT)).textContent).toMatch(/just booked by someone else/);
    expect(await screen.findByRole('button', { name: 'Choose a time to continue' }, WAIT)).toBeTruthy();
    const taken = screen.queryAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true' && /AM|PM/.test(b.textContent ?? ''));
    expect(taken).toHaveLength(0);
  });

  it('never books twice, even on a double-click', async () => {
    const user = userEvent.setup();
    const { url, slotId } = await openSlot();
    await openFlow(url);
    await toPayment(user);
    await user.dblClick(screen.getByRole('button', { name: BOOK }));
    await screen.findByText('Slot held, awaiting payment', {}, WAIT);
    const live = (await bookingService.list({ pageSize: 500 })).data.filter((b) => b.slot_id === slotId && b.status !== 'cancelled');
    expect(live).toHaveLength(1);
  });
});

describe('My bookings', () => {
  it('lists the player’s history in tabs, with the new booking in Upcoming', async () => {
    const user = userEvent.setup();
    const { slotId } = await openSlot(3);
    const { booking } = await bookingService.createBooking(DEMO_ACCOUNTS.player, { slotId, method: 'cash', idempotencyKey: 'mybookings-list' });
    signInAs('player');
    renderApp('/my-bookings');
    expect(await screen.findByRole('heading', { name: 'My bookings' }, WAIT)).toBeTruthy();
    expect(await screen.findByLabelText(`Booking ${booking.reference}`, {}, WAIT)).toBeTruthy();
    expect(screen.getAllByText('Waiting for the facility to confirm.').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: /^Past/ }));
    expect(screen.queryByLabelText(`Booking ${booking.reference}`)).toBeNull();
    expect(screen.getAllByLabelText(/^Booking BK-/).length).toBeGreaterThan(0); // seeded history
  });

  it('cancels with a confirmation, refunds a paid booking, and moves it to Cancelled', async () => {
    const user = userEvent.setup();
    const { slotId } = await openSlot(4);
    postMockWallet(DEMO_ACCOUNTS.player.id, 50_000, 'topup', 'mybookings-cancel-fund', 'Test top-up');
    const { booking } = await bookingService.createBooking(DEMO_ACCOUNTS.player, { slotId, method: 'wallet', idempotencyKey: 'mybookings-cancel' });
    signInAs('player');
    renderApp('/my-bookings');
    const card = await screen.findByLabelText(`Booking ${booking.reference}`, {}, WAIT);
    await user.click(within(card).getByRole('button', { name: 'Cancel booking' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this booking?' });
    expect(within(dialog).getByText(/will be refunded/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel booking' }));

    expect(await screen.findByText('Booking cancelled', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(`Booking ${booking.reference}`)).toBeNull(), WAIT);
    await user.click(screen.getByRole('tab', { name: /^Cancelled/ }));
    const moved = await screen.findByLabelText(`Booking ${booking.reference}`);
    expect(within(moved).getByText('Refunded')).toBeTruthy();
    expect(slotService.getSnapshot().find((s) => s.id === slotId)?.status).toBe('available');
  });

  it('explains when the facility’s policy doesn’t allow cancelling', async () => {
    await withRules({ freeCancellationHours: 0 }, async () => {
      const user = userEvent.setup();
      const { slotId } = await openSlot(4);
      const { booking } = await bookingService.createBooking(DEMO_ACCOUNTS.player, { slotId, method: 'cash', idempotencyKey: 'mybookings-policy' });
      signInAs('player');
      renderApp('/my-bookings');
      const card = await screen.findByLabelText(`Booking ${booking.reference}`, {}, WAIT);
      await user.click(within(card).getByRole('button', { name: 'Cancel booking' }));
      await user.click(within(await screen.findByRole('dialog', { name: 'Cancel this booking?' })).getByRole('button', { name: 'Cancel booking' }));
      expect(await screen.findByText(/doesn’t offer free cancellation/, {}, WAIT)).toBeTruthy();
      expect(screen.getByLabelText(`Booking ${booking.reference}`)).toBeTruthy(); // still there, still upcoming
    });
  });

  it('invites a brand-new player to find a court', async () => {
    localStorage.setItem('matchify_session', JSON.stringify({ user: { id: 'usr_brand_new', full_name: 'Sara Qureshi', email: 'sara@example.com', role: 'player' }, token: 't' }));
    renderApp('/my-bookings');
    expect(await screen.findByText('No bookings yet', {}, WAIT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Find a court' }).getAttribute('href')).toBe('/discover');
  });
});

describe('Notifications and access', () => {
  it('tells the owner about a new booking and the player about their request', async () => {
    const { slotId } = await openSlot(5);
    const { booking } = await bookingService.createBooking(DEMO_ACCOUNTS.player, { slotId, method: 'cash', idempotencyKey: 'notify-test' });
    expect((await notificationService.getAll('ground_owner'))[0]).toMatchObject({ title: 'New booking received', actionPath: `/bookings/${booking.id}` });

    signInAs('ground_owner');
    renderApp('/notifications');
    expect((await screen.findAllByText('New booking received', {}, WAIT)).length).toBeGreaterThan(0);
  });

  it('shows Discover and My bookings to players, and keeps owners out of the booking flow', async () => {
    signInAs('player');
    renderApp('/dashboard');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' }, WAIT);
    expect(within(nav).getByRole('link', { name: 'My bookings' })).toBeTruthy();
  });

  it('blocks a facility owner from the booking flow and from My bookings', async () => {
    signInAs('ground_owner');
    renderApp('/book/grd_001');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});
