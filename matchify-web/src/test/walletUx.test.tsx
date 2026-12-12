// Payment & billing (6.7) UX: printable receipts and the transaction type filter.
import { describe, expect, it } from 'vitest';
import { receiptHtml } from '@/utils/receipt';
import type { WalletTransaction } from '@/services/walletService';

const tx = { id: '77', amount: -3000, type: 'booking_payment', balanceAfter: 2000, bookingReference: 'BK-10042', description: 'Payment <for> "court"', createdAt: '2026-12-12T09:30:00Z' } as WalletTransaction;

describe('receipt', () => {
  it('shows the transaction in Pakistan time, escapes text, and labels simulated money', () => {
    const html = receiptHtml(tx, 'Booking payment', true);
    expect(html).toContain('#77');
    expect(html).toContain('−PKR 3,000');
    expect(html).toContain('PKR 2,000');
    expect(html).toContain('BK-10042');
    expect(html).toContain('2:30');
    expect(html).toContain('Payment &lt;for&gt; &quot;court&quot;');
    expect(html).not.toContain('<for>');
    expect(html).toMatch(/Simulated payment/);
    expect(receiptHtml(tx, 'Booking payment', false)).not.toMatch(/Simulated payment/);
  });
});

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { walletService } from '@/services/walletService';

describe('wallet page', () => {
  it('filters transactions by type, with an empty state, and offers receipts and the simulated-payment notice', async () => {
    const user = userEvent.setup();
    signInAs('player');
    await walletService.topUp(DEMO_ACCOUNTS.player.id, 1000, crypto.randomUUID());
    renderApp('/wallet');
    const WAIT = { timeout: 4000 };
    expect(await screen.findByText(/Simulated payment \(demo top-up\)/, {}, WAIT)).toBeTruthy();
    expect((await screen.findAllByRole('button', { name: 'Receipt' }, WAIT)).length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('Transaction type'), 'earning_reversal');
    expect(await screen.findByText('No transactions of this type', {}, WAIT)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Transaction type'), 'topup');
    const list = await screen.findByRole('list', {}, WAIT);
    expect(within(list).getAllByText('Top-up').length).toBeGreaterThan(0);
    expect(within(list).queryByText('Booking payment')).toBeNull();
  });
});
