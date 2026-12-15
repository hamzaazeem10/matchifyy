import { ScorecardPanel } from '@/components/scoring/Scoring';
import { Link } from 'react-router-dom';
import { NoShowRisk } from '@/components/bookings/NoShowRisk';
import { isLowReliability } from '@/utils/reliability';
import type { ReliabilityTierView } from '@/types/profile';
import { Info } from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { Drawer } from '@/components/ui/Drawer';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { AttendanceBadge } from '@/components/bookings/AttendanceBadge';
import { getAttendanceAction, getBookingActions } from '@/utils/bookingActions';
import { formatDateLabel, formatPKR, formatRelativeTime, formatTimeRange } from '@/utils/formatters';
import { paymentMethodLabels } from '@/utils/paymentLabels';
import { transferService } from '@/services/transferService';
import { TransferPanel } from './TransferPanel';
import type { BookingWithDetails } from '@/types';
import { BookingTracker } from './BookingTracker';
import { CheckInForm } from './CheckInForm';
import { lifecycleOf } from '@/utils/bookingLifecycle';

export type DrawerContent =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'notfound' }
  | { status: 'ready'; booking: BookingWithDetails };

interface BookingDrawerProps {
  content: DrawerContent;
  /** The booking player's reliability, when known. */
  reliability?: ReliabilityTierView;
  acting: boolean;
  onClose: () => void;
  onRetry: () => void;
  onConfirm: (booking: BookingWithDetails) => void;
  onCancel: (booking: BookingWithDetails) => void;
  /** Records a cash payment as received. Hidden when not given. */
  onMarkPaid?: (booking: BookingWithDetails) => void;
  /** Records whether the player turned up. Hidden when not given. */
  onMarkAttendance?: (booking: BookingWithDetails, status: 'present' | 'absent') => void;
  /** A bank transfer was approved, rejected or its balance recorded: reload the booking and the list. */
  onPaymentChanged?: () => void;
  /** The player's check-in code was verified. Hidden when not given. */
  onCheckedIn?: (booking: BookingWithDetails) => void;
}

const toneDot = { neutral: 'bg-text-faint', success: 'bg-brand', warning: 'bg-warning', danger: 'bg-danger' } as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border py-4 first:pt-0 last:border-b-0">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-faint">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-right text-sm font-medium text-text">{children}</dd>
    </div>
  );
}

export function BookingDrawer({ content, reliability, acting, onClose, onRetry, onConfirm, onCancel, onMarkPaid, onMarkAttendance, onPaymentChanged, onCheckedIn }: BookingDrawerProps) {
  const booking = content.status === 'ready' ? content.booking : null;
  const actions = booking ? getBookingActions(booking) : null;
  const showMarkPaid = !!(actions?.markPaid.visible && onMarkPaid);
  const attendance = booking && onMarkAttendance ? getAttendanceAction(booking) : null;

  const footer =
    booking && actions ? (
      actions.confirm.visible || actions.cancel.visible || showMarkPaid ? (
        <>
          {showMarkPaid && (
            <Button fullWidth variant="secondary" disabled={acting} onClick={() => onMarkPaid?.(booking)}>
              {actions.markPaid.label}
            </Button>
          )}
          {actions.confirm.visible && (
            <>
              <Button fullWidth disabled={acting || !!actions.confirm.disabledReason} onClick={() => onConfirm(booking)}>
                {actions.confirm.label}
              </Button>
              {actions.confirm.disabledReason && <p className="text-center text-xs text-warning">{actions.confirm.disabledReason}</p>}
            </>
          )}
          {actions.cancel.visible && (
            <Button fullWidth variant="danger" disabled={acting} onClick={() => onCancel(booking)}>
              {actions.cancel.label}
            </Button>
          )}
        </>
      ) : (
        <p className="flex items-start gap-2 text-xs text-text-muted">
          <Info size={14} className="mt-0.5 shrink-0" />
          This booking is {booking.status}, so it can’t be changed.
        </p>
      )
    ) : undefined;

  return (
    <Drawer open onClose={onClose} title={booking ? `Booking ${booking.reference}` : 'Booking details'} footer={footer}>
      {content.status === 'loading' && (
        <div className="flex flex-col gap-4" role="group" aria-busy="true" aria-label="Loading booking">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}

      {content.status === 'error' && <ErrorState title="We couldn't load this booking" onRetry={onRetry} />}

      {content.status === 'notfound' && (
        <ErrorState title="Booking not found" description="This booking may have been removed, or the link is incorrect. Go back to the bookings list and try again." />
      )}

      {booking && (
        <div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <BookingStatusBadge status={booking.status} />
            <PaymentStatusBadge status={booking.payment.status} />
            <span className="ml-auto">
              <CopyButton value={booking.reference} label="booking ID" />
            </span>
          </div>

          <Section title="Progress">
            <BookingTracker lifecycle={lifecycleOf(booking, 'venue')} layout="vertical" />
          </Section>

          {onCheckedIn && (booking.status === 'pending' || booking.status === 'confirmed' || booking.status === 'completed') && (
            <Section title="Check-in">
              <CheckInForm key={booking.id} booking={booking} onCheckedIn={onCheckedIn} />
            </Section>
          )}

          <Section title="Player">
            <dl>
              <Row label="Name">
                <Link to={`/players/${booking.player_id}`} className="text-brand hover:underline">
                  {booking.player_name}
                </Link>
              </Row>
              <Row label="Phone">{booking.playerPhone}</Row>
              <Row label="Email">{booking.playerEmail}</Row>
              {reliability && (
                <Row label="Reliability">
                  <span className="flex items-center justify-end gap-2">
                    {reliability.isNew ? 'New player' : reliability.reliabilityTier}
                  </span>
                </Row>
              )}
            </dl>
            <NoShowRisk key={booking.id} booking={booking} />
            {isLowReliability(reliability) && (
              <p role="note" className="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                {booking.player_name} has missed several bookings or matches. Players this low can only book by paying up front.
              </p>
            )}
          </Section>

          <Section title="Booking">
            <dl>
              <Row label="Facility">{booking.facilityName}</Row>
              <Row label="Court">{booking.courtName}</Row>
              <Row label="Sport">{booking.sportName}</Row>
              <Row label="Date">{formatDateLabel(booking.booking_date)}</Row>
              <Row label="Time">{formatTimeRange(booking.start_time, booking.end_time)}</Row>
              <Row label="Requested">{formatRelativeTime(booking.created_at)}</Row>
            </dl>
          </Section>

          <Section title="Payment">
            <dl>
              <Row label="Amount">{formatPKR(booking.payment.amount)}</Row>
              <Row label="Method">{paymentMethodLabels[booking.payment.method]}</Row>
              {booking.payment.transactionRef && <Row label="Transaction">{booking.payment.transactionRef}</Row>}
            </dl>
            {booking.payment.method === 'bank_transfer' && transferService.available() && (
              <div className="mt-3">
                <TransferPanel bookingId={booking.id} viewer="venue" onChanged={onPaymentChanged} />
              </div>
            )}
          </Section>

          {(booking.status === 'confirmed' || booking.status === 'completed') && (
            <Section title="Score">
              <ScorecardPanel key={booking.id} bookingId={booking.id} mode="venue" canChooseScorer={false} />
            </Section>
          )}

          {(booking.status === 'confirmed' || booking.status === 'completed') && (
            <Section title="Attendance">
              <dl>
                <Row label="Status">
                  <AttendanceBadge state={booking.attendance} />
                </Row>
              </dl>
              {attendance?.visible && (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="flex gap-2" role="group" aria-label="Record attendance">
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-pressed={booking.attendance === 'present'}
                      disabled={acting || !!attendance.disabledReason || booking.attendance === 'present'}
                      onClick={() => onMarkAttendance?.(booking, 'present')}
                    >
                      Mark present
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      aria-pressed={booking.attendance === 'absent'}
                      disabled={acting || !!attendance.disabledReason || booking.attendance === 'absent'}
                      onClick={() => onMarkAttendance?.(booking, 'absent')}
                    >
                      Mark no-show
                    </Button>
                  </div>
                  {attendance.disabledReason && <p className="text-xs text-text-muted">{attendance.disabledReason}</p>}
                </div>
              )}
              <p className="mt-2 text-xs text-text-faint">A no-show lowers the player’s reliability score. You can correct it for 7 days after the session.</p>
            </Section>
          )}

          <Section title="Timeline">
            <ol className="flex flex-col gap-3">
              {booking.history.map((event) => (
                <li key={event.id} className="flex items-start gap-3">
                  <span className={['mt-1.5 h-2 w-2 shrink-0 rounded-full', toneDot[event.tone]].join(' ')} aria-hidden="true" />
                  <div>
                    <p className="text-sm text-text">{event.label}</p>
                    <p className="text-xs text-text-faint">{formatRelativeTime(event.at)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </div>
      )}
    </Drawer>
  );
}
