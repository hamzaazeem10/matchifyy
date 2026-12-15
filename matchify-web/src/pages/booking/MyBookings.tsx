import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarX2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { CreateMatchModal } from '@/components/matches/CreateMatchModal';
import { AttendanceConfirm } from '@/components/bookings/AttendanceConfirm';
import { Tabs } from '@/components/ui/Tabs';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { ScorecardPanel } from '@/components/scoring/Scoring';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { bookingService } from '@/services/bookingService';
import { matchService } from '@/services/matchService';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails } from '@/types';
import { downloadBookingIcs } from '@/utils/calendar';
import { ReliabilityStatus } from '@/components/bookings/ReliabilityStatus';
import { TransferPanel } from '@/components/bookings/TransferPanel';
import { transferService } from '@/services/transferService';
import { attendanceService, previewSentence, type CancellationPreview } from '@/services/attendanceService';
import { BookingTracker } from '@/components/bookings/BookingTracker';
import { CheckInCode } from '@/components/bookings/CheckInCode';
import { useBookingUpdates } from '@/hooks/useBookingUpdates';
import { checkInOf, lifecycleOf } from '@/utils/bookingLifecycle';

type TabKey = 'upcoming' | 'past' | 'cancelled';
type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; bookings: BookingWithDetails[] };

const tabs: { key: TabKey; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

function tabOf(b: BookingWithDetails): TabKey {
  if (b.status === 'cancelled') return 'cancelled';
  if (b.status === 'completed' || hasTimePassed(b.booking_date, b.end_time)) return 'past';
  return 'upcoming';
}

function statusNote(b: BookingWithDetails): string | null {
  if (tabOf(b) !== 'upcoming') return null;
  if (b.status === 'pending' && b.payment.method === 'bank_transfer' && b.payment.status === 'pending') return 'Pay the venue by bank transfer, then send your payment details below. The venue confirms once it sees the money.';
  if (b.status === 'pending') return 'Waiting for the facility to confirm.';
  if (b.payment.status === 'pending') return b.payment.method === 'cash' ? 'Pay in cash at the venue.' : 'Payment still to be received.';
  return null;
}

export function MyBookings() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [matchIds, setMatchIds] = useState<Record<string, string>>({});
  const [matchFor, setMatchFor] = useState<string | null>(null);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<TabKey>('upcoming');
  const [cancelTarget, setCancelTarget] = useState<BookingWithDetails | null>(null);
  // The exact refund for cancelling right now, from the policy saved with the booking (null: not known / demo).
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!cancelTarget) return;
    let active = true;
    attendanceService
      .cancellationPreview(cancelTarget.id)
      .then((p: CancellationPreview | null) => active && p && setPreview({ id: cancelTarget.id, text: previewSentence(p, formatPKR) }))
      .catch(() => undefined); // the dialog still works with the general wording
    return () => {
      active = false;
    };
  }, [cancelTarget]);
  const [cancelling, setCancelling] = useState<string | null>(null);
  // A venue confirming, rejecting or checking a booking in notifies the player: reload so the tracker moves at once.
  const updates = useBookingUpdates();

  useEffect(() => {
    if (!user) return;
    let active = true;
    bookingService
      .listForPlayer(user)
      .then((bookings) => {
        if (!active) return;
        setState({ status: 'ready', bookings });
        matchService
          .getMatchIdsForBookings(bookings.map((b) => b.id))
          .then((ids) => active && setMatchIds(ids))
          .catch(() => undefined); // the match buttons are a convenience; the list works without them
      })
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [user, attempt, updates]);

  const cancel = useCallback(
    async (booking: BookingWithDetails) => {
      if (!user) return;
      setCancelling(booking.id);
      try {
        const updated = await bookingService.cancelByPlayer(user, booking.id);
        setState((prev) => (prev.status === 'ready' ? { status: 'ready', bookings: prev.bookings.map((b) => (b.id === updated.id ? updated : b)) } : prev));
        toast({
          title: 'Booking cancelled',
          description:
            updated.payment.status === 'refunded'
              ? updated.payment.method === 'wallet'
                ? `${formatPKR(updated.payment.amount)} is back in your wallet.`
                : `${formatPKR(updated.payment.amount)} will be returned by the facility.`
              : 'The slot has been released.',
          tone: 'success',
        });
      } catch (err) {
        toast({ title: 'We couldn’t cancel this booking', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
      } finally {
        setCancelling(null);
      }
    },
    [user, toast]
  );

  const bookings = state.status === 'ready' ? state.bookings : [];
  const counts = { upcoming: 0, past: 0, cancelled: 0 };
  bookings.forEach((b) => counts[tabOf(b)]++);
  const visible = bookings.filter((b) => tabOf(b) === tab);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">My bookings</h1>
        <p className="mt-1 text-sm text-text-muted">Your upcoming games and booking history.</p>
      </div>

      <ReliabilityStatus />

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load your bookings" onRetry={() => { setState({ status: 'loading' }); setAttempt((a) => a + 1); }} />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-3" role="group" aria-busy="true" aria-label="Loading your bookings">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title="No bookings yet"
          description="Find a court and book your first game."
          action={
            <Link to="/discover" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
              Find a court
            </Link>
          }
        />
      ) : (
        <>
          <Tabs label="Filter your bookings" tabs={tabs} value={tab} onChange={setTab} counts={counts} />
          {visible.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">Nothing in {tabs.find((t) => t.key === tab)?.label.toLowerCase()} right now.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {visible.map((b) => {
                const note = statusNote(b);
                return (
                  <li key={b.id}>
                    <Card aria-label={`Booking ${b.reference}`}>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-brand">{b.reference}</p>
                          <h2 className="mt-0.5 text-[15px] text-text">
                            {b.sportName} at {b.facilityName}
                          </h2>
                          <p className="mt-1 text-sm text-text-muted">
                            {b.courtName} · {formatDateLabel(b.booking_date)}, {formatTimeRange(b.start_time, b.end_time)}
                          </p>
                        </div>
                        <p className="text-base font-semibold tabular-nums text-text">{formatPKR(b.total_amount)}</p>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <BookingStatusBadge status={b.status} />
                        <PaymentStatusBadge status={b.payment.status} />
                      </div>
                      {note && <p className="mt-3 text-xs text-text-muted">{note}</p>}
                      {b.status === 'cancelled' && b.cancellationReason && <p className="mt-3 text-xs text-text-muted">Reason: {b.cancellationReason}</p>}
                      {(b.status === 'confirmed' || b.status === 'completed' || b.status === 'pending') && tabOf(b) === 'upcoming' && (
                        <div className="mt-4">
                          <CheckInCode checkIn={checkInOf(b)} reference={b.reference} />
                        </div>
                      )}
                      <details className="group mt-4 border-t border-border pt-4" open={tabOf(b) === 'upcoming'}>
                        <summary className="cursor-pointer text-sm font-medium text-text">
                          Track booking <span className="font-normal text-text-muted">· {lifecycleOf(b).label}</span>
                        </summary>
                        <div className="mt-4">
                          <BookingTracker lifecycle={lifecycleOf(b)} />
                        </div>
                      </details>
                      {b.status !== 'cancelled' && (
                        <details className="mt-4 border-t border-border pt-4" open={tabOf(b) !== 'upcoming'}>
                          <summary className="cursor-pointer text-sm font-medium text-text">Score</summary>
                          <div className="mt-3">
                            <ScorecardPanel bookingId={b.id} mode="booker" canChooseScorer={b.status === 'pending' || b.status === 'confirmed'} />
                          </div>
                        </details>
                      )}
                      {b.payment.method === 'bank_transfer' && transferService.available() && (
                        <details className="mt-4 border-t border-border pt-4" open={b.status === 'pending'}>
                          <summary className="cursor-pointer text-sm font-medium text-text">Payment</summary>
                          <div className="mt-3">
                            <TransferPanel bookingId={b.id} viewer="player" onChanged={() => setAttempt((a) => a + 1)} />
                          </div>
                        </details>
                      )}
                      {tabOf(b) === 'upcoming' && (
                        <div className="mt-4 border-t border-border pt-4">
                          <div className="flex flex-wrap gap-2">
                            {(b.status === 'pending' || b.status === 'confirmed') && <AttendanceConfirm bookingId={b.id} />}
                            {matchIds[b.id] ? (
                              <Link to={`/matches/${matchIds[b.id]}`} className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm text-text hover:bg-surface-raised">
                                View match
                              </Link>
                            ) : (
                              <Button variant="secondary" size="sm" onClick={() => setMatchFor(b.id)}>
                                Create match
                              </Button>
                            )}
                            <Button variant="secondary" size="sm" onClick={() => downloadBookingIcs(b)}>
                              Add to calendar
                            </Button>
                            <Button variant="secondary" size="sm" disabled={cancelling === b.id} onClick={() => setCancelTarget(b)}>
                              Cancel booking
                            </Button>
                          </div>
                        </div>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {matchFor && (
        <CreateMatchModal
          initialBookingId={matchFor}
          onClose={() => setMatchFor(null)}
          onCreated={(match) => {
            setMatchFor(null);
            toast({ title: 'Match created', description: 'Players can now ask to join.', tone: 'success' });
            navigate(`/matches/${match.id}`);
          }}
        />
      )}

      <ConfirmDialog
        open={!!cancelTarget}
        title="Cancel this booking?"
        description={
          cancelTarget
            ? `${cancelTarget.courtName} at ${cancelTarget.facilityName} on ${formatDateLabel(cancelTarget.booking_date)} will be released for other players. ${
                preview?.id === cancelTarget.id
                  ? preview.text
                  : `${cancelTarget.payment.status === 'paid' ? `Your ${formatPKR(cancelTarget.payment.amount)} payment will be refunded. ` : ''}Free cancellation depends on the facility’s policy.`
              }`
            : ''
        }
        confirmLabel="Cancel booking"
        cancelLabel="Keep booking"
        danger
        onClose={() => setCancelTarget(null)}
        onConfirm={() => {
          return cancelTarget ? cancel(cancelTarget) : undefined;
        }}
      />
    </div>
  );
}
