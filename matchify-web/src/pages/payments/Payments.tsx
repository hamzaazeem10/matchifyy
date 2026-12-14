import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { SearchX, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { PaymentSummaryCards } from '@/components/payments/PaymentSummaryCards';
import { RevenueBarChart } from '@/components/payments/RevenueBarChart';
import { PaymentsFilters } from '@/components/payments/PaymentsFilters';
import { PaymentsList } from '@/components/payments/PaymentsList';
import { PaymentDrawer } from '@/components/payments/PaymentDrawer';
import type { PaymentDrawerContent } from '@/components/payments/PaymentDrawer';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { DEFAULT_PAYMENT_PAGE_SIZE, paymentService } from '@/services/paymentService';
import { formatPKR } from '@/utils/formatters';
import type {
  DailyRevenuePoint,
  PaymentFilterState,
  PaymentListResult,
  PaymentQuery,
  PaymentStatus,
  PaymentSummary,
  PaymentWithDetails,
  RevenueRange,
} from '@/types';

const defaultFilters: PaymentFilterState = { search: '', method: 'all', from: '', to: '', sort: 'date_desc' };

const statusTabs: { key: PaymentStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'paid', label: 'Paid' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'void', label: 'Not charged' },
];

export function Payments() {
  const navigate = useNavigate();
  const toast = useToast();
  const openId = useMatch('/payments/:id')?.params.id;

  const [filters, setFilters] = useState<PaymentFilterState>(defaultFilters);
  const [status, setStatus] = useState<PaymentStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(filters.search, 300);

  // Bumped after a refund so the summary, chart and list all re-fetch the new figures from the service.
  const [refreshTick, setRefreshTick] = useState(0);

  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [summaryAttempt, setSummaryAttempt] = useState(0);

  const [range, setRange] = useState<RevenueRange>('past7');
  const [series, setSeries] = useState<{ range: RevenueRange; data: DailyRevenuePoint[] } | null>(null);
  const [seriesError, setSeriesError] = useState(false);
  const [seriesAttempt, setSeriesAttempt] = useState(0);

  const [result, setResult] = useState<PaymentListResult | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [listError, setListError] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);

  const [detail, setDetail] = useState<{ id: string; content: PaymentDrawerContent } | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [pendingRefund, setPendingRefund] = useState<PaymentWithDetails | null>(null);
  const [acting, setActing] = useState(false);

  useEffect(() => {
    let active = true;
    paymentService
      .getSummary()
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setSummaryError(false);
      })
      .catch(() => active && setSummaryError(true));
    return () => {
      active = false;
    };
  }, [refreshTick, summaryAttempt]);

  useEffect(() => {
    let active = true;
    paymentService
      .getRevenueSeries(range)
      .then((data) => {
        if (!active) return;
        setSeries({ range, data });
        setSeriesError(false);
      })
      .catch(() => active && setSeriesError(true));
    return () => {
      active = false;
    };
  }, [range, refreshTick, seriesAttempt]);

  const query = useMemo<PaymentQuery>(
    () => ({
      search: debouncedSearch,
      status,
      method: filters.method,
      from: filters.from || undefined,
      to: filters.to || undefined,
      sort: filters.sort,
      page,
      pageSize: DEFAULT_PAYMENT_PAGE_SIZE,
    }),
    [debouncedSearch, status, filters.method, filters.from, filters.to, filters.sort, page]
  );
  const queryKey = `${JSON.stringify(query)}#${refreshTick}#${listAttempt}`;

  useEffect(() => {
    let active = true;
    paymentService
      .list(query)
      .then((data) => {
        if (!active) return;
        setResult(data);
        setLoadedKey(queryKey);
        setListError(false);
      })
      .catch(() => active && setListError(true));
    return () => {
      active = false;
    };
  }, [query, queryKey]);

  const loading = loadedKey !== queryKey && !listError;

  useEffect(() => {
    if (!openId) return;
    let active = true;
    paymentService
      .getById(openId)
      .then((payment) => active && setDetail({ id: openId, content: { status: 'ready', payment } }))
      .catch((err) => {
        if (!active) return;
        const notFound = err instanceof ApiRequestError && err.statusCode === 404;
        setDetail({ id: openId, content: { status: notFound ? 'notfound' : 'error' } });
      });
    return () => {
      active = false;
    };
  }, [openId, detailAttempt]);

  const drawerContent: PaymentDrawerContent | null = openId ? (detail?.id === openId ? detail.content : { status: 'loading' }) : null;

  const patchFilters = useCallback((patch: Partial<PaymentFilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  }, []);

  const hasFilters =
    filters.search !== '' || filters.method !== 'all' || filters.from !== '' || filters.to !== '' || filters.sort !== 'date_desc' || status !== 'all';

  function clearFilters() {
    setFilters(defaultFilters);
    setStatus('all');
    setPage(1);
  }

  async function runRefund(payment: PaymentWithDetails) {
    setActing(true);
    try {
      const updated = await paymentService.refund(payment.id);
      setDetail({ id: updated.id, content: { status: 'ready', payment: updated } });
      setRefreshTick((t) => t + 1);
      toast({ title: 'Refund processed', description: `${formatPKR(updated.amount)} was refunded to ${updated.playerName}.`, tone: 'success' });
    } catch (err) {
      toast({ title: 'The refund didn’t go through', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setActing(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Payments</h1>
        <p className="mt-1 text-sm text-text-muted">Track earnings, review transactions and issue refunds.</p>
      </div>

      <PaymentSummaryCards summary={summary} error={summaryError} onRetry={() => { setSummaryError(false); setSummaryAttempt((a) => a + 1); }} />

      <RevenueBarChart
        range={range}
        onRangeChange={setRange}
        data={series && series.range === range ? series.data : null}
        error={seriesError}
        onRetry={() => { setSeriesError(false); setSeriesAttempt((a) => a + 1); }}
      />

      <div className="flex flex-col gap-4">
        <h2 className="text-lg text-text">Transactions</h2>

        <Tabs
          label="Filter payments by status"
          tabs={statusTabs}
          value={status}
          counts={result?.counts}
          onChange={(s) => {
            setStatus(s);
            setPage(1);
          }}
        />

        <PaymentsFilters filters={filters} onChange={patchFilters} hasFilters={hasFilters} onClear={clearFilters} />

        {listError ? (
          <ErrorState title="We couldn't load payments" onRetry={() => { setListError(false); setListAttempt((a) => a + 1); }} />
        ) : !result ? (
          <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading payments">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : result.total === 0 ? (
          hasFilters ? (
            <EmptyState icon={SearchX} title="No payments match these filters" description="Try a different status, date range or search." action={<Button variant="secondary" onClick={clearFilters}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={Wallet} title="No payments yet" description="Payments appear here when players pay for bookings." />
          )
        ) : (
          <>
            <PaymentsList payments={result.data} busy={loading} onOpen={(p) => navigate(`/payments/${p.id}`)} />
            <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={setPage} itemLabel="payments" />
          </>
        )}
      </div>

      {drawerContent && (
        <PaymentDrawer
          content={drawerContent}
          acting={acting}
          onClose={() => navigate('/payments')}
          onRetry={() => setDetailAttempt((a) => a + 1)}
          onRefund={setPendingRefund}
        />
      )}

      <ConfirmDialog
        open={!!pendingRefund}
        title="Refund this payment?"
        description={
          pendingRefund
            ? `${formatPKR(pendingRefund.amount)} will be refunded to ${pendingRefund.playerName} for booking ${pendingRefund.bookingReference}. ${
                pendingRefund.method === 'wallet'
                  ? pendingRefund.bookingStatus === 'completed'
                    ? 'It goes back to their wallet, and the same amount is taken back from your earnings.'
                    : 'It goes back to their wallet.'
                  : 'Return the money to them directly; this records it as refunded.'
              } This can’t be undone.`
            : ''
        }
        confirmLabel="Refund payment"
        cancelLabel="Keep payment"
        danger
        onClose={() => setPendingRefund(null)}
        onConfirm={() => {
          return pendingRefund ? runRefund(pendingRefund) : undefined;
        }}
      />
    </div>
  );
}
