import { describe, expect, it } from 'vitest';
import { analyticsService } from '@/services/analyticsService';
import { bookingService } from '@/services/bookingService';
import { courtService } from '@/services/courtService';
import { slotService } from '@/services/slotService';
import { getRangeForPreset } from '@/utils/analyticsRanges';
import { addDaysISO, todayISO } from '@/utils/slotTime';

// The whole seeded window: one week back, one week forward.
const ALL = { from: addDaysISO(todayISO(), -7), to: addDaysISO(todayISO(), 6) };

const courts = () => Object.fromEntries(courtService.getSnapshot().map((c) => [c.id, c]));
const inRange = (date: string, from = ALL.from, to = ALL.to) => date >= from && date <= to;
const sum = (nums: number[]) => nums.reduce((t, n) => t + n, 0);

describe('range presets', () => {
  it('resolves each preset to concrete dates (2026-10-07 is a Wednesday)', () => {
    expect(getRangeForPreset('today', '2026-10-07')).toEqual({ from: '2026-10-07', to: '2026-10-07' });
    expect(getRangeForPreset('last7', '2026-10-07')).toEqual({ from: '2026-10-01', to: '2026-10-07' });
    expect(getRangeForPreset('week', '2026-10-07')).toEqual({ from: '2026-10-05', to: '2026-10-11' }); // Monday - Sunday
    expect(getRangeForPreset('month', '2026-10-07')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('handles month lengths and a week that starts on Sunday', () => {
    expect(getRangeForPreset('month', '2028-02-15').to).toBe('2028-02-29'); // leap year
    expect(getRangeForPreset('week', '2026-10-11')).toEqual({ from: '2026-10-05', to: '2026-10-11' }); // Sunday belongs to the week that began Monday
  });
});

describe('analyticsService.getReport — recomputed independently from raw data', () => {
  it('reports consistent totals, status mix and cancellation rate', async () => {
    const report = await analyticsService.getReport(ALL);
    const raw = bookingService.getSnapshot().filter((b) => inRange(b.booking_date));

    expect(report.kpis.totalBookings).toBe(raw.length);
    const { pending, confirmed, completed, cancelled } = report.statusBreakdown;
    expect(pending + confirmed + completed + cancelled).toBe(raw.length);
    expect(report.kpis.cancellationRate).toBeCloseTo((cancelled / raw.length) * 100, 1);
    expect(report.kpis.revenue).toBe(sum(raw.filter((b) => b.payment.status === 'paid').map((b) => b.payment.amount)));
  });

  it('builds a daily trend, peak hours and peak days that all add up to the same bookings', async () => {
    const report = await analyticsService.getReport(ALL);
    const raw = bookingService.getSnapshot().filter((b) => inRange(b.booking_date));
    const live = raw.filter((b) => b.status !== 'cancelled').length;

    expect(report.range.days).toBe(14);
    expect(report.trend).toHaveLength(14);
    expect(sum(report.trend.map((p) => p.bookings))).toBe(live);
    expect(sum(report.trend.map((p) => p.cancelled))).toBe(raw.length - live);
    expect(sum(report.trend.map((p) => p.revenue))).toBe(report.kpis.revenue);
    expect(sum(report.peakHours.map((p) => p.bookings))).toBe(live);
    expect(sum(report.peakDays.map((p) => p.bookings))).toBe(live);
    expect(report.peakDays.map((d) => d.day)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  });

  it('computes utilization from slot hours: booked / (booked + still open), blocked excluded', async () => {
    const report = await analyticsService.getReport(ALL);
    const byId = courts();
    const slots = slotService.getSnapshot().filter((s) => inRange(s.date) && byId[s.court_id]?.status === 'active');
    const booked = slots.filter((s) => s.status === 'booked').length; // seeded slots are one hour each
    const open = slots.filter((s) => s.status === 'available').length;

    expect(report.kpis.bookedHours).toBe(booked);
    expect(report.kpis.availableHours).toBe(booked + open);
    expect(report.kpis.utilization).toBeCloseTo((booked / (booked + open)) * 100, 1);
    expect(report.kpis.utilization).toBeGreaterThan(0);
    expect(report.kpis.utilization).toBeLessThanOrEqual(100);
  });

  it('ranks courts by bookings and reports per-court revenue that matches the raw data', async () => {
    const report = await analyticsService.getReport(ALL);
    const bookings = report.courts.map((c) => c.bookings);
    expect(bookings).toEqual([...bookings].sort((a, b) => b - a));

    const top = report.courts[0];
    const raw = bookingService.getSnapshot().filter((b) => inRange(b.booking_date) && b.court_id === top.courtId && b.status !== 'cancelled');
    expect(top.bookings).toBe(raw.length);
    expect(top.revenue).toBe(sum(raw.filter((b) => b.payment.status === 'paid').map((b) => b.payment.amount)));
    expect(top.facilityName).not.toBe('');
    expect(report.highlights.topCourt).toContain(top.name);
  });

  it('breaks demand down by sport with shares that add up to 100%', async () => {
    const report = await analyticsService.getReport(ALL);
    expect(report.sports.length).toBeGreaterThan(1);
    expect(sum(report.sports.map((s) => s.share))).toBeGreaterThan(99);
    expect(sum(report.sports.map((s) => s.share))).toBeLessThan(101);
    expect(report.highlights.topSport).toBe(report.sports[0].name);
  });

  it('separates new from returning players and ranks the most active', async () => {
    const report = await analyticsService.getReport(ALL);
    expect(report.customers.newPlayers + report.customers.returningPlayers).toBe(report.kpis.activePlayers);
    expect(report.customers.topPlayers.length).toBeLessThanOrEqual(5);
    const counts = report.customers.topPlayers.map((p) => p.bookings);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });
});

describe('filters', () => {
  it('limits everything to one sport', async () => {
    const report = await analyticsService.getReport({ ...ALL, sportId: 'sport_futsal' });
    const byId = courts();
    const raw = bookingService.getSnapshot().filter((b) => inRange(b.booking_date) && byId[b.court_id].sport_id === 'sport_futsal');
    expect(report.kpis.totalBookings).toBe(raw.length);
    expect(report.sports.every((s) => s.name === 'Futsal')).toBe(true);
    expect(report.courts.every((c) => c.sportName === 'Futsal')).toBe(true);
  });

  it('limits everything to one court', async () => {
    const all = await analyticsService.getReport(ALL);
    const courtId = all.courts[0].courtId;
    const report = await analyticsService.getReport({ ...ALL, courtId });
    expect(report.courts).toHaveLength(1);
    expect(report.kpis.totalBookings).toBe(
      bookingService.getSnapshot().filter((b) => inRange(b.booking_date) && b.court_id === courtId).length
    );
  });

  it('limits everything to one facility', async () => {
    const facilityId = courtService.getSnapshot()[0].ground_id;
    const report = await analyticsService.getReport({ ...ALL, facilityId });
    const byId = courts();
    expect(report.kpis.totalBookings).toBe(
      bookingService.getSnapshot().filter((b) => inRange(b.booking_date) && byId[b.court_id].ground_id === facilityId).length
    );
  });

  it('supports a single-day range', async () => {
    const report = await analyticsService.getReport({ from: todayISO(), to: todayISO() });
    expect(report.range.days).toBe(1);
    expect(report.trend).toHaveLength(1);
  });
});

describe('edge cases', () => {
  it('returns clean zeros — no NaN — when there is no data in the period', async () => {
    const report = await analyticsService.getReport({ from: '2031-01-01', to: '2031-01-07' });
    expect(report.kpis).toMatchObject({ totalBookings: 0, revenue: 0, cancellationRate: 0, activePlayers: 0 });
    expect(Number.isNaN(report.kpis.utilization)).toBe(false);
    expect(report.highlights).toEqual({ busiestHour: undefined, busiestDay: undefined, topCourt: undefined, topSport: undefined });
    expect(report.sports).toEqual([]);
  });

  it('rejects an end date before the start date and an over-long range with readable messages', async () => {
    await expect(analyticsService.getReport({ from: '2026-10-10', to: '2026-10-01' })).rejects.toThrow(/end date must be on or after the start date/i);
    await expect(analyticsService.getReport({ from: '2024-01-01', to: '2026-01-01' })).rejects.toThrow(/366 days or fewer/);
  });
});
