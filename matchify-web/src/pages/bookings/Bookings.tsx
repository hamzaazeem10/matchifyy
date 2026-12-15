import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarCheck, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { profileService } from '@/services/profileService';
import type { ReliabilityTierView } from '@/types/profile';
import { ReasonModal } from '@/components/admin/ReasonModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { BookingsFilters } from '@/components/bookings/BookingsFilters';
import { BookingStatusTabs } from '@/components/bookings/BookingStatusTabs';
import { BookingsList } from '@/components/bookings/BookingsList';
import { BookingDrawer } from '@/components/bookings/BookingDrawer';
import type { DrawerContent } from '@/components/bookings/BookingDrawer';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useBookingUpdates } from '@/hooks/useBookingUpdates';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { bookingService, DEFAULT_PAGE_SIZE } from '@/services/bookingService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type {
  BookingFilterState,
  BookingListResult,
  BookingQuery,
  BookingStatus,
  BookingWithDetails,
  CourtWithDetails,
  FacilityWithDetails,
} from '@/types';

const defaultFilters: BookingFilterState = {
  search: '',
  from: '',
  to: '',
  facilityId: 'all',
  courtId: 'all',
  sportId: 'all',
  paymentStatus: 'all',
  sort: 'date_desc',
};

const validStatuses: (BookingStatus | 'all')[] = ['all', 'pending', 'confirmed', 'completed', 'cancelled'];
const parseStatus = (value: string | null): BookingStatus | 'all' => (validStatuses.find((s) => s === value) ?? 'all');
const parseDate = (value: string | null): string => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '');

type PendingAction = { type: 'confirm' | 'cancel' | 'mark_paid' | 'no_show'; booking: BookingWithDetails } | null;

export function Bookings() {
  const navigate = useNavigate();
  const toast = useToast();
  const openId = useMatch('/bookings/:id')?.params.id;
  const [searchParams] = useSearchParams();

  // Other pages deep-link here (e.g. the dashboard's "Pending requests" card), so seed the filters from the URL once.
  const [filters, setFilters] = useState<BookingFilterState>(() => ({
    ...defaultFilters,
    from: parseDate(searchParams.get('from')),
    to: parseDate(searchParams.get('to')),
    facilityId: searchParams.get('facility') ?? 'all',
  }));
  const [status, setStatus] = useState<BookingStatus | 'all'>(() => parseStatus(searchParams.get('status')));
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(filters.search, 300);

  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);

  const [result, setResult] = useState<BookingListResult | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [listError, setListError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const [detail, setDetail] = useState<{ id: string; content: DrawerContent } | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  // Reliability for the players on screen, so the owner is warned about ones who often don't turn up.
  const [reliability, setReliability] = useState<Record<string, ReliabilityTierView>>({});
  const [pending, setPending] = useState<PendingAction>(null);
  const [acting, setActing] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([courtService.getAll(), groundService.getAll()])
      .then(([c, f]) => {
        if (!active) return;
        setCourts(c);
        setFacilities(f);
      })
      .catch(() => undefined); // filter lists are a convenience; the page still works without them
    return () => {
      active = false;
    };
  }, []);

  const query = useMemo<BookingQuery>(
    () => ({
      search: debouncedSearch,
      status,
      paymentStatus: filters.paymentStatus,
      facilityId: filters.facilityId,
      courtId: filters.courtId,
      sportId: filters.sportId,
      from: filters.from || undefined,
      to: filters.to || undefined,
      sort: filters.sort,
      page,
      pageSize: DEFAULT_PAGE_SIZE,
    }),
    [debouncedSearch, status, filters.paymentStatus, filters.facilityId, filters.courtId, filters.sportId, filters.from, filters.to, filters.sort, page]
  );
  // New bookings and players' cancellations notify the venue: reload the list and the open booking when they arrive.
  const updates = useBookingUpdates();
  const queryKey = `${JSON.stringify(query)}#${attempt}#${updates}`;

  useEffect(() => {
    let active = true;
    bookingService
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

  // Load the booking shown in the drawer whenever the URL points at one.
  useEffect(() => {
    if (!openId) return;
    let active = true;
    bookingService
      .getById(openId)
      .then((booking) => active && setDetail({ id: openId, content: { status: 'ready', booking } }))
      .catch((err) => {
        if (!active) return;
        const notFound = err instanceof ApiRequestError && err.statusCode === 404;
        setDetail({ id: openId, content: { status: notFound ? 'notfound' : 'error' } });
      });
    return () => {
      active = false;
    };
  }, [openId, detailAttempt, updates]);

  useEffect(() => {
    const ids = [...(result?.data ?? []).map((b) => b.player_id), ...(detail?.content.status === 'ready' ? [detail.content.booking.player_id] : [])];
    if (ids.length === 0) return;
    let active = true;
    profileService
      .getReliabilityTiers(ids)
      .then((scores) => active && setReliability((prev) => ({ ...prev, ...scores })))
      .catch(() => undefined); // the warning is a convenience; the bookings list works without it
    return () => {
      active = false;
    };
  }, [result, detail]);

  const drawerContent: DrawerContent | null = openId ? (detail?.id === openId ? detail.content : { status: 'loading' }) : null;

  const patchFilters = useCallback((patch: Partial<BookingFilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  }, []);

  const hasFilters =
    filters.search !== '' ||
    filters.from !== '' ||
    filters.to !== '' ||
    filters.facilityId !== 'all' ||
    filters.courtId !== 'all' ||
    filters.sportId !== 'all' ||
    filters.paymentStatus !== 'all' ||
    filters.sort !== 'date_desc' ||
    status !== 'all';

  function clearFilters() {
    setFilters(defaultFilters);
    setStatus('all');
    setPage(1);
  }

  const closeDrawer = useCallback(() => navigate('/bookings'), [navigate]);

  async function runAction(action: NonNullable<PendingAction>, reason?: string) {
    setActing(true);
    try {
      const updated =
        action.type === 'confirm'
          ? await bookingService.confirm(action.booking.id)
          : action.type === 'no_show'
            ? await bookingService.markAttendance(action.booking.id, 'absent')
            : action.type === 'mark_paid'
            ? await bookingService.markPaid(action.booking.id)
            : await bookingService.cancel(action.booking.id, 'owner', reason);
      setDetail({ id: updated.id, content: { status: 'ready', booking: updated } });
      setAttempt((a) => a + 1); // refresh list + tab counts
      if (action.type === 'no_show') {
        toast({ title: 'Marked as a no-show', description: `${updated.player_name} has been told, and their reliability score was updated.`, tone: 'success' });
        return;
      }
      if (action.type === 'mark_paid') {
        toast({ title: 'Payment recorded', description: `${formatPKR(updated.payment.amount)} from ${updated.player_name} is marked as received.`, tone: 'success' });
        return;
      }
      toast({
        title: action.type === 'confirm' ? 'Booking confirmed' : action.booking.status === 'pending' ? 'Request rejected' : 'Booking cancelled',
        description:
          action.type === 'cancel'
            ? updated.payment.status === 'refunded'
              ? updated.payment.method === 'wallet'
                ? 'The slot is available again and the payment went back to the player’s wallet.'
                : 'The slot is available again. Return the payment to the player.'
              : 'The slot is available again.'
            : `${updated.player_name} has been notified.`,
        tone: 'success',
      });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setActing(false);
    }
  }

  async function markPresent(booking: BookingWithDetails) {
    setActing(true);
    try {
      const updated = await bookingService.markAttendance(booking.id, 'present');
      setDetail({ id: updated.id, content: { status: 'ready', booking: updated } });
      setAttempt((a) => a + 1);
      toast({ title: 'Marked present', description: `${updated.player_name}’s attendance is recorded.`, tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setActing(false);
    }
  }

  function dialogCopy(action: NonNullable<PendingAction>) {
    const b = action.booking;
    const when = `${formatDateLabel(b.booking_date)}, ${formatTimeRange(b.start_time, b.end_time)}`;
    if (action.type === 'no_show') {
      return {
        title: 'Mark as a no-show?',
        description: `Record that ${b.player_name} didn’t turn up for ${b.courtName} on ${when}. This lowers their reliability score and they’ll be notified. You can correct it for 7 days.`,
        confirmLabel: 'Mark no-show',
        cancelLabel: 'Go back',
        danger: true,
      };
    }
    if (action.type === 'mark_paid') {
      return {
        title: 'Mark this payment as received?',
        description: `Record that you received ${formatPKR(b.payment.amount)} from ${b.player_name} ${b.payment.method === 'cash' ? 'in cash' : 'by bank transfer'} for ${when}. ${b.player_name} will be notified.`,
        confirmLabel: 'Mark as received',
        cancelLabel: 'Not yet',
        danger: false,
      };
    }
    if (action.type === 'confirm') {
      return {
        title: 'Confirm this booking?',
        description: `${b.player_name} will be told that ${b.courtName} at ${b.facilityName} is confirmed for ${when}.`,
        confirmLabel: 'Confirm booking',
        cancelLabel: 'Not yet',
        danger: false,
      };
    }
    const refund = b.payment.status === 'paid' ? ` The ${formatPKR(b.payment.amount)} payment will be refunded to the player.` : '';
    return {
      title: b.status === 'pending' ? 'Reject this request?' : 'Cancel this booking?',
      description: `${b.courtName} on ${when} will be released so other players can book it.${refund} This can’t be undone.`,
      confirmLabel: b.status === 'pending' ? 'Reject request' : 'Cancel booking',
      cancelLabel: b.status === 'pending' ? 'Go back' : 'Keep booking',
      danger: true,
    };
  }

  const dialog = pending ? dialogCopy(pending) : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Bookings</h1>
        <p className="mt-1 text-sm text-text-muted">Review requests, confirm or cancel bookings, and track payments.</p>
      </div>

      <BookingStatusTabs
        value={status}
        counts={result?.counts}
        onChange={(s) => {
          setStatus(s);
          setPage(1);
        }}
      />

      <BookingsFilters filters={filters} onChange={patchFilters} facilities={facilities} courts={courts} hasFilters={hasFilters} onClear={clearFilters} />

      {listError ? (
        <ErrorState title="We couldn't load bookings" onRetry={() => { setListError(false); setAttempt((a) => a + 1); }} />
      ) : !result ? (
        <div className="flex flex-col gap-3" role="group" aria-busy="true" aria-label="Loading bookings">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : result.total === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={SearchX}
            title="No bookings match these filters"
            description="Try a different status, date range or search."
            action={<Button variant="secondary" onClick={clearFilters}>Clear filters</Button>}
          />
        ) : (
          <EmptyState
            icon={CalendarCheck}
            title="No bookings yet"
            description="Bookings will appear here when players reserve your courts."
            action={
              <Link to="/slots" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
                Create a slot
              </Link>
            }
          />
        )
      ) : (
        <>
          <BookingsList bookings={result.data} reliability={reliability} busy={loading} onOpen={(b) => navigate(`/bookings/${b.id}`)} />
          <Pagination page={result.page} totalPages={result.totalPages} total={result.total} pageSize={result.pageSize} onPageChange={setPage} itemLabel="bookings" />
        </>
      )}

      {drawerContent && (
        <BookingDrawer
          content={drawerContent}
          reliability={drawerContent?.status === 'ready' ? reliability[drawerContent.booking.player_id] : undefined}
          acting={acting}
          onClose={closeDrawer}
          onRetry={() => setDetailAttempt((a) => a + 1)}
          onConfirm={(booking) => setPending({ type: 'confirm', booking })}
          onCancel={(booking) => setPending({ type: 'cancel', booking })}
          onMarkPaid={(booking) => setPending({ type: 'mark_paid', booking })}
          onMarkAttendance={(booking, status) => (status === 'absent' ? setPending({ type: 'no_show', booking }) : void markPresent(booking))}
          onCheckedIn={(booking) => {
            setDetail({ id: booking.id, content: { status: 'ready', booking } });
            setAttempt((a) => a + 1);
            toast({ title: 'Checked in', description: `${booking.player_name} is checked in for ${booking.courtName}. Their code can’t be used again.`, tone: 'success' });
          }}
          onPaymentChanged={() => {
            setDetailAttempt((a) => a + 1);
            setAttempt((a) => a + 1);
          }}
        />
      )}

      <ConfirmDialog
        open={!!pending && !!dialog && pending.type !== 'cancel'}
        title={dialog?.title ?? ''}
        description={dialog?.description ?? ''}
        confirmLabel={dialog?.confirmLabel ?? 'Confirm'}
        cancelLabel={dialog?.cancelLabel}
        danger={dialog?.danger}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending) runAction(pending);
        }}
      />

      {/* Declining or cancelling a player's booking needs a reason: they lose a game they were counting on. */}
      {pending?.type === 'cancel' && (
        <ReasonModal
          title={pending.booking.status === 'pending' ? 'Decline this request' : 'Cancel this booking'}
          description={`${pending.booking.player_name} is told, with your reason. ${dialog?.description ?? ''}`.trim()}
          label="Reason for the player"
          placeholder="For example: the court is closed for repairs that day"
          confirmLabel={pending.booking.status === 'pending' ? 'Decline request' : 'Cancel booking'}
          onSubmit={async (reason) => {
            const action = pending;
            setPending(null);
            await runAction(action, reason);
          }}
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
}
