import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, FileSpreadsheet, FileText, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { AnalyticsFilters } from '@/components/analytics/AnalyticsFilters';
import { KpiCards } from '@/components/analytics/KpiCards';
import { Highlights } from '@/components/analytics/Highlights';
import { PeakDaysChart, PeakHoursChart, TrendChart } from '@/components/analytics/BookingCharts';
import { CourtPerformanceTable } from '@/components/analytics/CourtPerformanceTable';
import { CustomersCard, SportPerformanceCard } from '@/components/analytics/SportsAndCustomers';
import { analyticsService, MAX_RANGE_DAYS } from '@/services/analyticsService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { formatDateLabel } from '@/utils/formatters';
import { DemandForecastCard } from '@/components/ai/DemandForecast';
import { DemandInsightsCard } from '@/components/ai/DemandInsights';
import { RevenueForecastCard } from '@/components/ai/RevenueForecast';
import { UserActivityCard } from '@/components/analytics/UserActivityCard';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { isLive } from '@/services/api';
import { reportService } from '@/services/reportService';
import { getRangeForPreset } from '@/utils/analyticsRanges';
import { daysBetweenISO } from '@/utils/slotTime';
import type { AnalyticsFilterState, AnalyticsQuery, AnalyticsReport, CourtWithDetails, FacilityWithDetails } from '@/types';

const defaultFilters: AnalyticsFilterState = { preset: 'last7', customFrom: '', customTo: '', facilityId: 'all', sportId: 'all', courtId: 'all' };

export function Analytics() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);
  const [filters, setFilters] = useState<AnalyticsFilterState>(defaultFilters);
  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);

  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([courtService.getAll(), groundService.getAll()])
      .then(([c, f]) => {
        if (!active) return;
        setCourts(c);
        setFacilities(f);
      })
      .catch(() => undefined); // only powers the filter dropdowns; the report still works without them
    return () => {
      active = false;
    };
  }, []);

  // Work out the concrete dates and validate a custom range before asking the service anything.
  const { range, rangeError } = useMemo(() => {
    if (filters.preset !== 'custom') return { range: getRangeForPreset(filters.preset), rangeError: null };
    if (!filters.customFrom || !filters.customTo) return { range: null, rangeError: 'Choose a start and end date to see your analytics.' };
    if (filters.customTo < filters.customFrom) return { range: null, rangeError: 'The end date must be on or after the start date.' };
    if (daysBetweenISO(filters.customFrom, filters.customTo) + 1 > MAX_RANGE_DAYS) {
      return { range: null, rangeError: `Choose a range of ${MAX_RANGE_DAYS} days or fewer.` };
    }
    return { range: { from: filters.customFrom, to: filters.customTo }, rangeError: null };
  }, [filters.preset, filters.customFrom, filters.customTo]);

  const query = useMemo<AnalyticsQuery | null>(
    () => (range ? { ...range, facilityId: filters.facilityId, sportId: filters.sportId, courtId: filters.courtId } : null),
    [range, filters.facilityId, filters.sportId, filters.courtId]
  );
  const queryKey = query ? `${JSON.stringify(query)}#${attempt}` : null;

  useEffect(() => {
    if (!query || !queryKey) return;
    let active = true;
    analyticsService
      .getReport(query)
      .then((data) => {
        if (!active) return;
        setReport(data);
        setLoadedKey(queryKey);
        setError(null);
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : 'Something went wrong.'));
    return () => {
      active = false;
    };
  }, [query, queryKey]);

  const loading = !!queryKey && loadedKey !== queryKey && !error;

  const patchFilters = useCallback((patch: Partial<AnalyticsFilterState>) => setFilters((prev) => ({ ...prev, ...patch })), []);
  const hasFilters = filters.preset !== 'last7' || filters.facilityId !== 'all' || filters.sportId !== 'all' || filters.courtId !== 'all';

  async function exportReport(format: 'csv' | 'pdf') {
    if (!query) return;
    setExporting(format);
    try {
      const name = await reportService.download({ type: 'analytics', ...query }, format);
      toast({ title: 'Download started', description: name, tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t export analytics', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setExporting(null);
    }
  }

  const periodLabel = report
    ? report.range.from === report.range.to
      ? formatDateLabel(report.range.from)
      : `${formatDateLabel(report.range.from)} – ${formatDateLabel(report.range.to)}`
    : '';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Analytics</h1>
          <p className="mt-1 text-sm text-text-muted">
            {isAdmin ? 'How the whole platform is doing' : 'How your courts are performing'}
            {periodLabel ? ` · ${periodLabel}` : ''}.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" icon={<FileSpreadsheet size={14} />} onClick={() => exportReport('csv')} disabled={!query || !!exporting}>
            {exporting === 'csv' ? 'Preparing…' : 'Export CSV'}
          </Button>
          {isLive('reports') && (
            <Button size="sm" variant="secondary" icon={<FileText size={14} />} onClick={() => exportReport('pdf')} disabled={!query || !!exporting}>
              {exporting === 'pdf' ? 'Preparing…' : 'Export PDF'}
            </Button>
          )}
        </div>
      </div>

      <AnalyticsFilters filters={filters} onChange={patchFilters} facilities={facilities} courts={courts} rangeError={rangeError} hasFilters={hasFilters} onClear={() => setFilters(defaultFilters)} />

      {/* Admins see it too (proposal 6.14: "peak-hour heat map visible on admin dashboard"): approved venues (up to 30 at once), or one. */}
      <DemandForecastCard facilityId={filters.facilityId !== 'all' ? filters.facilityId : undefined} names={Object.fromEntries(facilities.map((f) => [f.id, f.name]))} />
      {!isAdmin && <DemandInsightsCard facilityId={filters.facilityId !== 'all' ? filters.facilityId : facilities[0]?.id} name={facilities.find((f) => f.id === (filters.facilityId !== 'all' ? filters.facilityId : facilities[0]?.id))?.name} />}
      {user?.role === 'ground_owner' && <RevenueForecastCard facilityId={filters.facilityId !== 'all' ? filters.facilityId : facilities[0]?.id} name={facilities.find((f) => f.id === (filters.facilityId !== 'all' ? filters.facilityId : facilities[0]?.id))?.name} />}

      {error ? (
        <ErrorState title="We couldn't load analytics" description={error} onRetry={() => { setError(null); setAttempt((a) => a + 1); }} />
      ) : !report ? (
        rangeError ? null : (
          <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading analytics">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-32" />
              ))}
            </div>
            <Skeleton className="h-72" />
          </div>
        )
      ) : report.kpis.totalBookings === 0 && !report.userActivity ? (
        <EmptyState
          icon={hasFilters ? SearchX : BarChart3}
          title="No bookings in this period"
          description={isAdmin ? 'Try a longer period or different filters.' : 'Try a longer period or different filters. Analytics appear once players book your courts.'}
          action={hasFilters ? <Button variant="secondary" onClick={() => setFilters(defaultFilters)}>Reset filters</Button> : undefined}
        />
      ) : (
        <div aria-busy={loading} className={['flex flex-col gap-6 transition-opacity', loading ? 'opacity-60' : ''].join(' ')}>
          <KpiCards report={report} />
          <Highlights report={report} />
          <TrendChart data={report.trend} />
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <PeakHoursChart data={report.peakHours} busiest={report.highlights.busiestHour} />
            <PeakDaysChart data={report.peakDays} busiest={report.highlights.busiestDay} />
          </div>
          <CourtPerformanceTable courts={report.courts} />
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <SportPerformanceCard sports={report.sports} />
            <CustomersCard customers={report.customers} />
          </div>
          {report.userActivity && <UserActivityCard activity={report.userActivity} />}
        </div>
      )}
    </div>
  );
}
