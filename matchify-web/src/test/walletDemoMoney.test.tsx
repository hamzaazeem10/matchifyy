// Simulated wallet money is always labelled, and when the server switches it off (no payment provider) the money
// forms disappear instead of pretending to work. The API is mocked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, signInAs } from '@/test/renderApp';
import { walletService } from '@/services/walletService';

afterEach(() => vi.restoreAllMocks());

const page = { data: [], page: 1, pageSize: 10, total: 0, totalPages: 1 };

describe('wallet: demo money', () => {
  it('labels the balance as demo money while top-ups are simulated', async () => {
    vi.spyOn(walletService, 'get').mockResolvedValue({ balance: 2500, recent: [], demoMoney: true });
    vi.spyOn(walletService, 'transactions').mockResolvedValue(page);
    signInAs('player');
    renderApp('/wallet');
    expect(await screen.findByText('Demo money')).toBeTruthy();
    expect(await screen.findByText(/no real money is charged/)).toBeTruthy();
  });

  it('hides the top-up form and explains why when the server has no payment provider', async () => {
    vi.spyOn(walletService, 'get').mockResolvedValue({ balance: 2500, recent: [], demoMoney: false });
    vi.spyOn(walletService, 'transactions').mockResolvedValue(page);
    signInAs('player');
    renderApp('/wallet');
    // Never shown, not even before the wallet has loaded.
    expect(screen.queryByText('Demo money')).toBeNull();
    expect(await screen.findByText(/Adding and withdrawing money isn’t available yet/)).toBeTruthy();
    expect(screen.queryByText('Demo money')).toBeNull();
    expect(screen.queryByLabelText('Top-up amount (PKR)')).toBeNull();
  });
});
