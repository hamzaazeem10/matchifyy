import { api, ApiRequestError, downloadFile, isLive, mockDelay, saveFile } from './api';
import { analyticsService } from './analyticsService';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { formatPKR } from '@/utils/formatters';
import { reportToCsv } from '@/utils/reportCsv';
import type { BookingWithDetails, Report, ReportFormat, ReportQuery, ReportType } from '@/types';

export const REPORTS: { type: ReportType; title: string; description: string; adminOnly?: boolean }[] = [
  { type: 'bookings', title: 'Bookings', description: 'Every booking in the period: who, when, where, status, attendance and payment.' },
  { type: 'revenue', title: 'Revenue', description: 'Money collected, refunded and still to collect, by day, facility and payment method.' },
  { type: 'analytics', title: 'Analytics summary', description: 'Headline figures, courts, sports, peak days and hours, top players.' },
  { type: 'tournaments', title: 'Tournament statistics', description: 'Tournaments running in the period with teams, games played and champions.' },
  { type: 'users', title: 'User activity', description: 'Every account with sign-ups, last activity, bookings and matches.', adminOnly: true },
];

const params = (q: ReportQuery) => ({
  from: q.from,
  to: q.to,
  ground_id: q.facilityId && q.facilityId !== 'all' ? q.facilityId : undefined,
  sport_id: q.sportId && q.sportId !== 'all' ? q.sportId : undefined,
  court_id: q.courtId && q.courtId !== 'all' ? q.courtId : undefined,
});

// ------------------------------------------------------------------ demo mode
// The same shapes the backend returns, computed from the demo data. PDF files are drawn by the server only.
const periodLabel = (q: ReportQuery) => (q.from === q.to ? q.from : `${q.from} – ${q.to}`);
const now = () => new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function inScope(b: BookingWithDetails, q: ReportQuery, courts = courtService.getSnapshot()) {
  if (b.booking_date < q.from || b.booking_date > q.to) return false;
  const court = courts.find((c) => c.id === b.court_id);
  if (q.facilityId && q.facilityId !== 'all' && court?.ground_id !== q.facilityId) return false;
  return true;
}

async function mockReport(q: ReportQuery): Promise<Report> {
  const base = (title: string): Report => ({ title, subtitle: `All your facilities · ${periodLabel(q)}`, generatedAt: now(), summary: [], sections: [] });
  const bookings = bookingService.getSnapshot().filter((b) => inScope(b, q)).sort((a, b) => `${a.booking_date}${a.start_time}`.localeCompare(`${b.booking_date}${b.start_time}`));

  if (q.type === 'bookings') {
    const r = base('Booking report');
    const paid = bookings.filter((b) => b.payment.status === 'paid').reduce((t, b) => t + b.payment.amount, 0);
    r.summary = [
      { label: 'Bookings', value: String(bookings.length) },
      { label: 'Cancelled', value: String(bookings.filter((b) => b.status === 'cancelled').length) },
      { label: 'Paid', value: formatPKR(paid) },
    ];
    r.sections.push({
      title: 'Bookings',
      columns: [
        { key: 'reference', label: 'Reference' },
        { key: 'date', label: 'Date' },
        { key: 'time', label: 'Time' },
        { key: 'facility', label: 'Facility' },
        { key: 'court', label: 'Court' },
        { key: 'player', label: 'Player' },
        { key: 'status', label: 'Status' },
        { key: 'paymentStatus', label: 'Payment status' },
        { key: 'amount', label: 'Amount', align: 'right', kind: 'money' },
      ],
      rows: bookings.map((b) => ({
        reference: b.reference,
        date: b.booking_date,
        time: `${b.start_time}–${b.end_time}`,
        facility: b.facilityName,
        court: b.courtName,
        player: b.player_name,
        status: b.status,
        paymentStatus: b.payment.status,
        amount: b.total_amount,
      })),
    });
    return r;
  }

  if (q.type === 'revenue') {
    const r = base('Revenue report');
    const collected = bookings.filter((b) => b.payment.status === 'paid').reduce((t, b) => t + b.payment.amount, 0);
    const refunded = bookings.filter((b) => b.payment.status === 'refunded').reduce((t, b) => t + b.payment.amount, 0);
    r.summary = [
      { label: 'Collected', value: formatPKR(collected) },
      { label: 'Refunded', value: formatPKR(refunded) },
    ];
    const byDay = new Map<string, { collected: number; refunded: number }>();
    bookings.forEach((b) => {
      const e = byDay.get(b.booking_date) ?? { collected: 0, refunded: 0 };
      if (b.payment.status === 'paid') e.collected += b.payment.amount;
      if (b.payment.status === 'refunded') e.refunded += b.payment.amount;
      byDay.set(b.booking_date, e);
    });
    r.sections.push({
      title: 'By day',
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'collected', label: 'Collected', align: 'right', kind: 'money' },
        { key: 'refunded', label: 'Refunded', align: 'right', kind: 'money' },
      ],
      rows: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, e]) => ({ date, ...e })),
    });
    return r;
  }

  if (q.type === 'analytics') {
    const a = await analyticsService.getReport({ from: q.from, to: q.to, facilityId: q.facilityId, sportId: q.sportId, courtId: q.courtId });
    const r = base('Analytics report');
    r.summary = [
      { label: 'Bookings', value: String(a.kpis.totalBookings) },
      { label: 'Revenue', value: formatPKR(a.kpis.revenue) },
      { label: 'Utilisation', value: `${a.kpis.utilization}%` },
    ];
    r.sections.push({
      title: 'Courts',
      columns: [
        { key: 'name', label: 'Court' },
        { key: 'facilityName', label: 'Facility' },
        { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
        { key: 'revenue', label: 'Revenue', align: 'right', kind: 'money' },
        { key: 'utilization', label: 'Utilisation', align: 'right', kind: 'percent' },
      ],
      rows: a.courts.map((c) => ({ ...c })),
    });
    return r;
  }
  throw new ApiRequestError('This report is available once Matchify is connected to its server.', 501);
}

export const reportService = {
  /** The report as JSON, for the on-screen preview (long tables are cut short; the files have every row). */
  async get(q: ReportQuery): Promise<Report> {
    if (!isLive('reports')) return mockDelay(await mockReport(q), 400);
    return api.get<Report>(`/reports/${q.type}`, { params: params(q) });
  },

  /** Downloads the report file. */
  async download(q: ReportQuery, format: ReportFormat): Promise<string> {
    if (!isLive('reports')) {
      if (format === 'pdf') throw new ApiRequestError('PDF files are created by the Matchify server. In demo mode, download the CSV instead.', 501);
      const report = await mockReport(q);
      const filename = `matchify-${q.type}-${q.from}-to-${q.to}.csv`;
      saveFile(new Blob([reportToCsv(report)], { type: 'text/csv;charset=utf-8' }), filename);
      return filename;
    }
    const { blob, filename } = await downloadFile(`/reports/${q.type}`, { ...params(q), format });
    saveFile(blob, filename);
    return filename;
  },
};
