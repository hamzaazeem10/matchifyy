import { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { ReportPreview } from '@/components/reports/ReportPreview';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { isLive } from '@/services/api';
import { groundService } from '@/services/groundService';
import { REPORTS, reportService } from '@/services/reportService';
import { MAX_RANGE_DAYS } from '@/services/analyticsService';
import { addDaysISO, daysBetweenISO, todayISO } from '@/utils/slotTime';
import type { FacilityWithDetails, Report, ReportFormat, ReportType } from '@/types';

type Period = 'this_month' | 'last_month' | 'last_30' | 'this_year' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
function rangeFor(period: Exclude<Period, 'custom'>, today = todayISO()): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number);
  switch (period) {
    case 'this_month':
      return { from: `${y}-${pad(m)}-01`, to: today };
    case 'last_month': {
      const first = new Date(y, m - 2, 1);
      const last = new Date(y, m - 1, 0);
      return { from: `${first.getFullYear()}-${pad(first.getMonth() + 1)}-01`, to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}` };
    }
    case 'last_30':
      return { from: addDaysISO(today, -29), to: today };
    case 'this_year':
      return { from: `${y}-01-01`, to: today };
  }
}

const periodLabels: Record<Period, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  last_30: 'Last 30 days',
  this_year: 'This year so far',
  custom: 'Custom dates',
};

export function Reports() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';
  const reports = REPORTS.filter((r) => isAdmin || !r.adminOnly);

  const [type, setType] = useState<ReportType>('bookings');
  const [period, setPeriod] = useState<Period>('this_month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [facilityId, setFacilityId] = useState('all');
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [state, setState] = useState<{ key: string; report?: Report; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState<ReportFormat | null>(null);

  useEffect(() => {
    groundService.getAll().then(setFacilities, () => undefined); // only powers the facility filter
  }, []);

  const { range, rangeError } = useMemo(() => {
    if (period !== 'custom') return { range: rangeFor(period), rangeError: null };
    if (!custom.from || !custom.to) return { range: null, rangeError: 'Choose a start and an end date.' };
    if (custom.to < custom.from) return { range: null, rangeError: 'The end date must be on or after the start date.' };
    if (daysBetweenISO(custom.from, custom.to) + 1 > MAX_RANGE_DAYS) return { range: null, rangeError: `Choose a range of ${MAX_RANGE_DAYS} days or fewer.` };
    return { range: custom, rangeError: null };
  }, [period, custom]);

  const usesFacility = type !== 'users';
  const query = range ? { type, ...range, facilityId: usesFacility ? facilityId : undefined } : null;
  const key = query ? `${JSON.stringify(query)}#${attempt}` : '';

  useEffect(() => {
    if (!query) return;
    let active = true;
    reportService.get(query).then(
      (report) => active && setState({ key, report }),
      (err: unknown) => active && setState({ key, error: err instanceof Error ? err.message : 'Something went wrong.' })
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the query
  }, [key]);

  async function download(format: ReportFormat) {
    if (!query) return;
    setDownloading(format);
    try {
      const name = await reportService.download(query, format);
      toast({ title: 'Download started', description: name, tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t download the report', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setDownloading(null);
    }
  }

  const current = reports.find((r) => r.type === type)!;
  const loading = !!query && state?.key !== key;
  const pdfAvailable = isLive('reports');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl text-text">Reports</h1>
        <p className="mt-1 text-sm text-text-muted">
          {isAdmin ? 'Platform-wide reports to download as CSV (for Excel) or PDF.' : 'Reports on your facilities to download as CSV (for Excel) or PDF.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[20rem_1fr]">
        <Card padding="sm" className="h-fit">
          <fieldset>
            <legend className="mb-2 px-1 text-xs uppercase tracking-wide text-text-faint">Report</legend>
            <div className="flex flex-col gap-1" role="radiogroup" aria-label="Report">
              {reports.map((r) => (
                <label
                  key={r.type}
                  className={[
                    'flex cursor-pointer gap-3 rounded-xl border px-3 py-2.5 transition-colors',
                    r.type === type ? 'border-brand/50 bg-brand/10' : 'border-transparent hover:bg-surface-raised',
                  ].join(' ')}
                >
                  <input
                    type="radio"
                    name="report"
                    value={r.type}
                    checked={r.type === type}
                    onChange={() => setType(r.type)}
                    aria-label={r.title}
                    aria-describedby={`report-desc-${r.type}`}
                    className="mt-1 accent-[var(--color-brand)]"
                  />
                  <span>
                    <span className="block text-sm text-text" aria-hidden="true">
                      {r.title}
                    </span>
                    <span id={`report-desc-${r.type}`} className="block text-xs text-text-muted">
                      {r.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card padding="sm">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Select label="Period" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                {(Object.keys(periodLabels) as Period[]).map((p) => (
                  <option key={p} value={p}>
                    {periodLabels[p]}
                  </option>
                ))}
              </Select>
              {usesFacility && (
                <Select label="Facility" value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>
                  <option value="all">{isAdmin ? 'All facilities' : 'All your facilities'}</option>
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
            {period === 'custom' && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-lg">
                <Input label="From" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
                <Input label="To" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
              </div>
            )}
            {rangeError && (
              <p role="alert" className="mt-2 text-sm text-danger">
                {rangeError}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <Button icon={<FileSpreadsheet size={15} />} onClick={() => download('csv')} disabled={!query || !!downloading}>
                {downloading === 'csv' ? 'Preparing…' : 'Download CSV'}
              </Button>
              <Button
                variant="secondary"
                icon={<FileText size={15} />}
                onClick={() => download('pdf')}
                disabled={!query || !!downloading || !pdfAvailable}
                title={pdfAvailable ? undefined : 'PDF files are created by the Matchify server, which demo mode doesn’t use.'}
              >
                {downloading === 'pdf' ? 'Preparing…' : 'Download PDF'}
              </Button>
              <p className="flex items-center gap-1.5 text-xs text-text-faint">
                <Download size={13} aria-hidden /> Files include every row; the preview shows the first 200.
              </p>
            </div>
          </Card>

          {!query ? null : state?.error && state.key === key ? (
            <ErrorState title={`We couldn't prepare the ${current.title.toLowerCase()} report`} description={state.error} onRetry={() => setAttempt((a) => a + 1)} />
          ) : !state?.report ? (
            <Skeleton className="h-96 w-full rounded-2xl" aria-label="Loading report" />
          ) : (
            <div aria-busy={loading} className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              <ReportPreview report={state.report} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
