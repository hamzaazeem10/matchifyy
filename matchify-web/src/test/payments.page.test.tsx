import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { paymentService } from '@/services/paymentService';
import type { PaymentWithDetails } from '@/types';

const WAIT = { timeout: 6000 };

async function pick(query: Parameters<typeof paymentService.list>[0], filter: (p: PaymentWithDetails) => boolean = () => true) {
  const found = (await paymentService.list({ pageSize: 500, ...query })).data.find(filter);
  expect(found, 'seed data should contain a matching payment').toBeTruthy();
  return found as PaymentWithDetails;
}

async function openPayments(path = '/payments') {
  signInAs('ground_owner');
  renderApp(path);
  expect(await screen.findByRole('heading', { name: 'Payments' }, WAIT)).toBeTruthy();
}

const drawer = () => screen.getByRole('dialog', { name: /^Payment · BK-/ });

describe('Payments overview', () => {
  it('shows the five earnings figures, a revenue chart and a transactions list', async () => {
    await openPayments();
    const summary = await screen.findByLabelText('Earnings summary', {}, WAIT);
    ['Revenue today', 'This week', 'This month', 'Pending', 'Refunded'].forEach((label) => {
      expect(within(summary).getByText(label)).toBeTruthy();
    });
    expect(screen.getByRole('heading', { name: 'Revenue' })).toBeTruthy();
    expect((await screen.findAllByRole('button', { name: /^Open payment / }, WAIT)).length).toBeGreaterThanOrEqual(10);
  });

  it('switches the revenue period', async () => {
    const user = userEvent.setup();
    await openPayments();
    const past = await screen.findByRole('button', { name: 'Last 7 days' });
    const next = screen.getByRole('button', { name: 'Next 7 days' });
    expect(past.getAttribute('aria-pressed')).toBe('true');
    await user.click(next);
    expect(next.getAttribute('aria-pressed')).toBe('true');
    expect(past.getAttribute('aria-pressed')).toBe('false');
    expect(await screen.findByText(/Already paid for upcoming sessions/, {}, WAIT)).toBeTruthy();
  });

  it('filters by status tab and the total matches that tab’s count', async () => {
    const user = userEvent.setup();
    await openPayments();
    await screen.findAllByRole('button', { name: /^Open payment / }, WAIT);
    const tab = screen.getByRole('tab', { name: /^Failed/ });
    const count = Number(tab.textContent?.replace(/\D/g, ''));
    await user.click(tab);
    await waitFor(() => expect(screen.getByText(/Showing/).textContent).toMatch(new RegExp(`of ${count} payments`)), WAIT);
  });

  it('finds a payment by transaction reference', async () => {
    const user = userEvent.setup();
    const target = await pick({ status: 'paid' }, (p) => !!p.transactionRef);
    await openPayments();
    await user.type(await screen.findByRole('searchbox', { name: 'Search payments' }), target.transactionRef as string);
    // Wait for the debounced search to apply: the total collapses from ~1000 to just the matching payment(s).
    await waitFor(() => {
      const total = Number(screen.getByText(/Showing/).textContent?.match(/of (\d+) payments/)?.[1]);
      expect(total).toBeGreaterThan(0);
      expect(total).toBeLessThanOrEqual(3);
    }, WAIT);
    expect(screen.getAllByRole('button', { name: new RegExp(`Open payment ${target.transactionRef}`) }).length).toBeGreaterThan(0);
  });

  it('shows a helpful empty state when nothing matches', async () => {
    const user = userEvent.setup();
    await openPayments();
    await user.type(await screen.findByRole('searchbox', { name: 'Search payments' }), 'zzzz-nothing');
    expect(await screen.findByText('No payments match these filters', {}, WAIT)).toBeTruthy();
  });
});

describe('Payment details and refunds', () => {
  it('opens from a deep link and links back to the booking', async () => {
    const payment = await pick({ status: 'paid' });
    await openPayments(`/payments/${payment.id}`);
    const d = await screen.findByRole('dialog', { name: `Payment · ${payment.bookingReference}` }, WAIT);
    ['Payment', 'Booking', 'Payment history'].forEach((h) => expect(within(d).getByRole('heading', { name: h })).toBeTruthy());
    expect(within(d).getByRole('link', { name: payment.bookingReference }).getAttribute('href')).toBe(`/bookings/${payment.bookingId}`);
    expect(within(d).getByText(/never marks a payment as paid on its own/i)).toBeTruthy();
  });

  it('refunds a finished booking’s payment after a confirmation that spells out the consequence', async () => {
    const user = userEvent.setup();
    const payment = await pick({ status: 'paid' }, (p) => p.bookingStatus === 'completed');
    const before = await paymentService.getSummary();
    await openPayments(`/payments/${payment.id}`);
    const d = await screen.findByRole('dialog', { name: `Payment · ${payment.bookingReference}` }, WAIT);

    await user.click(within(d).getByRole('button', { name: /^Refund PKR/ }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Refund this payment?' });
    expect(within(confirmDialog).getByText(new RegExp(payment.playerName))).toBeTruthy();
    expect(within(confirmDialog).getByText(/can’t be undone/)).toBeTruthy();
    await user.click(within(confirmDialog).getByRole('button', { name: 'Refund payment' }));

    expect(await screen.findByText('Refund processed', {}, WAIT)).toBeTruthy();
    await waitFor(() => expect(within(drawer()).getByText('Refunded')).toBeTruthy(), WAIT);
    expect(within(drawer()).queryByRole('button', { name: /^Refund PKR/ })).toBeNull();
    expect(within(drawer()).getByText(/has been refunded/i)).toBeTruthy();

    // The earnings summary re-fetched: one more refund than before.
    const summary = screen.getByLabelText('Earnings summary');
    const expected = before.refundedCount + 1;
    await waitFor(() => expect(within(summary).getByText(`${expected} ${expected === 1 ? 'refund' : 'refunds'}`)).toBeTruthy(), WAIT);
  });

  it('lets the owner back out of a refund without changing anything', async () => {
    const user = userEvent.setup();
    const payment = await pick({ status: 'paid' }, (p) => p.bookingStatus === 'completed');
    await openPayments(`/payments/${payment.id}`);
    const d = await screen.findByRole('dialog', { name: `Payment · ${payment.bookingReference}` }, WAIT);
    await user.click(within(d).getByRole('button', { name: /^Refund PKR/ }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Refund this payment?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Keep payment' }));
    expect((await paymentService.getById(payment.id)).status).toBe('paid');
  });

  it('disables the refund and explains why while the booking is still active', async () => {
    const payment = await pick({ status: 'paid' }, (p) => p.bookingStatus === 'confirmed');
    await openPayments(`/payments/${payment.id}`);
    const d = await screen.findByRole('dialog', { name: `Payment · ${payment.bookingReference}` }, WAIT);
    expect(within(d).getByRole('button', { name: /^Refund PKR/ }).hasAttribute('disabled')).toBe(true);
    expect(within(d).getByText(/Cancel the booking and the payment is refunded automatically/)).toBeTruthy();
  });

  it('offers no refund for a payment that was never collected', async () => {
    const payment = await pick({ status: 'pending' });
    await openPayments(`/payments/${payment.id}`);
    const d = await screen.findByRole('dialog', { name: `Payment · ${payment.bookingReference}` }, WAIT);
    expect(within(d).queryByRole('button', { name: /^Refund PKR/ })).toBeNull();
    expect(within(d).getByText(/nothing to refund/i)).toBeTruthy();
  });

  it('shows a clear message for an unknown payment', async () => {
    await openPayments('/payments/not-a-real-payment');
    expect(await screen.findByText('Payment not found', {}, WAIT)).toBeTruthy();
  });

  it('blocks a Player from the Payments page', async () => {
    signInAs('player');
    renderApp('/payments');
    expect(await screen.findByText(/don.t have access to this page/i, {}, WAIT)).toBeTruthy();
  });
});
