import { describe, expect, it } from 'vitest';
import { dashboardService } from '@/services/dashboardService';
import { bookingService } from '@/services/bookingService';
import { paymentService } from '@/services/paymentService';
import { courtService } from '@/services/courtService';
import { slotService } from '@/services/slotService';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type { BookingWithDetails } from '@/types';

const today = todayISO();
const sum = (nums: number[]) => nums.reduce((t, n) => t + n, 0);
const paid = (b: BookingWithDetails) => (b.payment.status === 'paid' ? b.payment.amount : 0);
const live = () => bookingService.getSnapshot().filter((b) => b.status !== 'cancelled');

describe('owner dashboard — recomputed independently from raw records', () => {
  it('reports today’s revenue, bookings and pending requests that match the underlying data', async () => {
    const { stats } = await dashboardService.getOwnerDashboard();
    const all = bookingService.getSnapshot();

    expect(stats.revenueToday).toBe(sum(all.filter((b) => b.booking_date === today).map(paid)));
    expect(stats.revenueYesterday).toBe(sum(all.filter((b) => b.booking_date === addDaysISO(today, -1)).map(paid)));
    expect(stats.bookingsToday).toBe(live().filter((b) => b.booking_date === today).length);
    expect(stats.bookingsYesterday).toBe(live().filter((b) => b.booking_date === addDaysISO(today, -1)).length);
    expect(stats.pendingRequests).toBe(all.filter((b) => b.status === 'pending' && b.booking_date >= today).length);
  });

  it('agrees with the Payments page on today’s revenue', async () => {
    const [{ stats }, summary] = await Promise.all([dashboardService.getOwnerDashboard(), paymentService.getSummary()]);
    expect(stats.revenueToday).toBe(summary.revenueToday);
  });

  it('computes slot availability and occupancy from today’s slots on operating courts', async () => {
    const { stats } = await dashboardService.getOwnerDashboard();
    const active = new Set(courtService.getSnapshot().filter((c) => c.status === 'active').map((c) => c.id));
    const slots = slotService.getSnapshot().filter((s) => s.date === today && active.has(s.court_id));
    const booked = slots.filter((s) => s.status === 'booked').length;
    const open = slots.filter((s) => s.status === 'available');

    expect(stats.bookedSlotsToday).toBe(booked);
    expect(stats.bookableSlotsToday).toBe(booked + open.length);
    expect(stats.availableSlotsToday).toBe(open.filter((s) => !hasTimePassed(s.date, s.start_time)).length);
    expect(stats.occupancyToday).toBeCloseTo((booked / (booked + open.length)) * 100, 1);
  });

  it('builds a 7-day revenue series that matches the Payments chart', async () => {
    const { revenue } = await dashboardService.getOwnerDashboard();
    const payments = await paymentService.getRevenueSeries('past7');
    expect(revenue).toHaveLength(7);
    expect(revenue.map((p) => p.revenue)).toEqual(payments.map((p) => p.revenue));
  });

  it('builds booking trends at the three granularities the chart offers', async () => {
    const { bookingTrend } = await dashboardService.getOwnerDashboard();
    const between = (from: string, to: string) => live().filter((b) => b.booking_date >= from && b.booking_date <= to).length;

    expect(bookingTrend['7d']).toHaveLength(7);
    expect(sum(bookingTrend['7d'].map((p) => p.bookings))).toBe(between(addDaysISO(today, -6), today));
    expect(bookingTrend['30d'].map((p) => p.label)).toEqual(['Week 1', 'Week 2', 'Week 3', 'Week 4']);
    expect(sum(bookingTrend['30d'].map((p) => p.bookings))).toBe(between(addDaysISO(today, -27), today));
    expect(bookingTrend['3m']).toHaveLength(3);
    const [y, m] = today.split('-').map(Number);
    const firstOfWindow = new Date(y, m - 3, 1);
    const from = `${firstOfWindow.getFullYear()}-${String(firstOfWindow.getMonth() + 1).padStart(2, '0')}-01`;
    expect(sum(bookingTrend['3m'].map((p) => p.bookings))).toBe(between(from, today));
  });

  it('lists today’s non-cancelled bookings, focusing on what is still to play', async () => {
    const { todaysBookings } = await dashboardService.getOwnerDashboard();
    const todays = live().filter((b) => b.booking_date === today);
    const remaining = todays.filter((b) => !hasTimePassed(b.booking_date, b.end_time));

    expect(todaysBookings.total).toBe(todays.length);
    expect(todaysBookings.remaining).toBe(remaining.length);
    expect(todaysBookings.items.length).toBeLessThanOrEqual(8);
    const ids = new Set(todays.map((b) => b.id));
    expect(todaysBookings.items.every((i) => ids.has(i.id))).toBe(true);
    if (remaining.length > 0) {
      const upcoming = new Set(remaining.map((b) => b.id));
      expect(todaysBookings.items.every((i) => upcoming.has(i.id))).toBe(true);
    }
  });

  it('shows recent activity newest first, never from the future', async () => {
    const { recentActivity } = await dashboardService.getOwnerDashboard();
    expect(recentActivity.length).toBeGreaterThan(0);
    expect(recentActivity.length).toBeLessThanOrEqual(8);
    const times = recentActivity.map((a) => a.timestamp);
    expect(times).toEqual([...times].sort().reverse());
    expect(times.every((t) => new Date(t).getTime() <= Date.now())).toBe(true);
    expect(recentActivity.every((a) => a.description.length > 10)).toBe(true);
  });
});

describe('the dashboard reacts to changes made elsewhere', () => {
  it('drops a request from "pending" and logs the confirmation when the owner confirms a booking', async () => {
    const before = await dashboardService.getOwnerDashboard();
    const candidate = (await bookingService.list({ status: 'pending', pageSize: 500 })).data.find(
      (b) => b.payment.status !== 'failed' && !hasTimePassed(b.booking_date, b.start_time)
    ) as BookingWithDetails;
    expect(candidate).toBeTruthy();

    await bookingService.confirm(candidate.id);
    const after = await dashboardService.getOwnerDashboard();

    expect(after.stats.pendingRequests).toBe(before.stats.pendingRequests - 1);
    expect(after.recentActivity[0].type).toBe('booking_confirmed');
    expect(after.recentActivity[0].description).toContain(candidate.player_name);
  });

  it('logs the cancellation and refund, and frees the slot and revenue when a booking today is cancelled', async () => {
    const before = await dashboardService.getOwnerDashboard();
    const all = (await bookingService.list({ status: 'confirmed', paymentStatus: 'paid', pageSize: 500 })).data;
    // Prefer a session today that hasn't started, so today's numbers must move; otherwise any future one.
    const todayUpcoming = all.find((b) => b.booking_date === today && !hasTimePassed(b.booking_date, b.start_time));
    const booking = (todayUpcoming ?? all.find((b) => b.booking_date > today)) as BookingWithDetails;
    expect(booking).toBeTruthy();

    await bookingService.cancel(booking.id);
    const after = await dashboardService.getOwnerDashboard();

    const recentTypes = after.recentActivity.slice(0, 4).map((a) => a.type);
    expect(recentTypes).toContain('booking_cancelled');
    expect(recentTypes).toContain('payment_refunded');

    if (todayUpcoming) {
      expect(after.stats.bookingsToday).toBe(before.stats.bookingsToday - 1);
      expect(after.stats.revenueToday).toBe(before.stats.revenueToday - booking.payment.amount);
      expect(after.stats.availableSlotsToday).toBe(before.stats.availableSlotsToday + 1);
      expect(after.stats.bookedSlotsToday).toBe(before.stats.bookedSlotsToday - 1);
    }
  });
});
