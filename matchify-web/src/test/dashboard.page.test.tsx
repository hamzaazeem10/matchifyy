import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import { dashboardService } from '@/services/dashboardService';
import { paymentService } from '@/services/paymentService';
import { formatPKR } from '@/utils/formatters';
import { todayISO } from '@/utils/slotTime';
import type { OwnerDashboardData } from '@/types';

const WAIT = { timeout: 6000 };

async function openDashboard() {
  signInAs('ground_owner');
  renderApp('/dashboard');
  return screen.findByLabelText('Today at a glance', {}, WAIT);
}

afterEach(() => vi.restoreAllMocks());

describe('Owner dashboard', () => {
  it('shows a skeleton while loading, then the five live figures', async () => {
    signInAs('ground_owner');
    renderApp('/dashboard');
    expect(await screen.findByLabelText('Loading dashboard', {}, WAIT)).toBeTruthy(); // the page chunk loads lazily, then shows its skeleton

    const glance = await screen.findByLabelText('Today at a glance', {}, WAIT);
    ["Today's Revenue", "Today's Bookings", 'Available Slots', 'Occupancy Rate', 'Pending Requests'].forEach((label) => {
      expect(within(glance).getByText(label)).toBeTruthy();
    });
    expect(screen.getByRole('heading', { name: "Today's Bookings" })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Recent Activity' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Revenue' })).toBeTruthy();
  });

  it('uses factual comparisons instead of invented percentage changes', async () => {
    const glance = await openDashboard();
    expect(within(glance).getAllByText(/^Yesterday:/).length).toBe(2);
    expect(screen.queryByText(/from yesterday/i)).toBeNull();
  });

  it('shows the same revenue today as the Payments page', async () => {
    const glance = await openDashboard();
    const summary = await paymentService.getSummary();
    expect(within(glance).getAllByText(formatPKR(summary.revenueToday)).length).toBeGreaterThan(0);
  });

  it('links each of today’s bookings to its detail drawer', async () => {
    const user = userEvent.setup();
    await openDashboard();
    const link = (await screen.findAllByRole('link', { name: /\d{1,2}:\d{2} (AM|PM) – \d{1,2}:\d{2} (AM|PM)/ }, WAIT))[0];
    expect(link.getAttribute('href')).toMatch(/^\/bookings\/bkg_/);
    await user.click(link);
    expect(await screen.findByRole('dialog', { name: /^Booking BK-/ }, WAIT)).toBeTruthy();
  });

  it('opens Bookings on the Pending tab from the Pending Requests card', async () => {
    const user = userEvent.setup();
    await openDashboard();
    const card = screen.getByRole('link', { name: /Pending Requests/ });
    expect(card.getAttribute('href')).toBe('/bookings?status=pending');
    await user.click(card);
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Pending/ }).getAttribute('aria-selected')).toBe('true'), WAIT);
  });

  it('opens Bookings filtered to today from "View all"', async () => {
    const user = userEvent.setup();
    await openDashboard();
    await user.click(screen.getByRole('link', { name: /View all/ }));
    const from = (await screen.findByLabelText('From', {}, WAIT)) as HTMLInputElement;
    expect(from.value).toBe(todayISO());
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe(todayISO());
  });

  it('shows a recoverable error if the data cannot be loaded', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(dashboardService, 'getOwnerDashboard').mockRejectedValueOnce(new Error('network down'));
    signInAs('ground_owner');
    renderApp('/dashboard');
    expect(await screen.findByText("We couldn't load your dashboard", {}, WAIT)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Today at a glance', {}, WAIT)).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('shows helpful empty states on a quiet day', async () => {
    const quiet: OwnerDashboardData = {
      stats: { revenueToday: 0, revenueYesterday: 0, bookingsToday: 0, bookingsYesterday: 0, availableSlotsToday: 0, bookedSlotsToday: 0, bookableSlotsToday: 0, occupancyToday: 0, pendingRequests: 0 },
      revenue: [],
      bookingTrend: { '7d': [], '30d': [], '3m': [] },
      todaysBookings: { total: 0, remaining: 0, items: [] },
      recentActivity: [],
    };
    vi.spyOn(dashboardService, 'getOwnerDashboard').mockResolvedValue(quiet);
    await openDashboard();
    expect(screen.getByText('No bookings today')).toBeTruthy();
    expect(screen.getByText('Nothing scheduled today')).toBeTruthy();
    expect(screen.getByText('No recent activity yet.')).toBeTruthy();
  });
});
