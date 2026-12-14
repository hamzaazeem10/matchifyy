import { Link } from 'react-router-dom';
import { Info, RotateCcw } from 'lucide-react';
import { Drawer } from '@/components/ui/Drawer';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { getRefundState } from '@/utils/paymentActions';
import { paymentMethodLabels, transactionLabel } from '@/utils/paymentLabels';
import { formatDateLabel, formatPKR, formatRelativeTime, formatTimeRange } from '@/utils/formatters';
import type { PaymentWithDetails } from '@/types';

export type PaymentDrawerContent =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'notfound' }
  | { status: 'ready'; payment: PaymentWithDetails };

interface PaymentDrawerProps {
  content: PaymentDrawerContent;
  acting: boolean;
  onClose: () => void;
  onRetry: () => void;
  onRefund: (payment: PaymentWithDetails) => void;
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

function footerNote(payment: PaymentWithDetails): string | null {
  switch (payment.status) {
    case 'refunded':
      return 'This payment has been refunded to the player.';
    case 'pending':
      return 'This payment hasn’t been received yet. There is nothing to refund.';
    case 'failed':
      return 'This payment failed, so no money was collected and there is nothing to refund.';
    case 'void':
      return 'The booking was cancelled before this was paid, so nothing was charged.';
    default:
      return null;
  }
}

export function PaymentDrawer({ content, acting, onClose, onRetry, onRefund }: PaymentDrawerProps) {
  const payment = content.status === 'ready' ? content.payment : null;
  const refund = payment ? getRefundState(payment) : null;
  const note = payment ? footerNote(payment) : null;

  const footer =
    payment && refund ? (
      refund.visible ? (
        <>
          <Button fullWidth variant="danger" icon={<RotateCcw size={15} />} disabled={acting || !!refund.disabledReason} onClick={() => onRefund(payment)}>
            Refund {formatPKR(payment.amount)}
          </Button>
          {refund.disabledReason && <p className="text-center text-xs text-warning">{refund.disabledReason}</p>}
        </>
      ) : note ? (
        <p className="flex items-start gap-2 text-xs text-text-muted">
          <Info size={14} className="mt-0.5 shrink-0" />
          {note}
        </p>
      ) : undefined
    ) : undefined;

  return (
    <Drawer open onClose={onClose} title={payment ? `Payment · ${payment.bookingReference}` : 'Payment details'} footer={footer}>
      {content.status === 'loading' && (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading payment">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}
      {content.status === 'error' && <ErrorState title="We couldn't load this payment" onRetry={onRetry} />}
      {content.status === 'notfound' && (
        <ErrorState title="Payment not found" description="This payment may have been removed, or the link is incorrect. Go back to the payments list and try again." />
      )}

      {payment && (
        <div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <PaymentStatusBadge status={payment.status} />
            <span className="text-xs text-text-faint">Booking</span>
            <BookingStatusBadge status={payment.bookingStatus} />
          </div>

          <Section title="Payment">
            <dl>
              <Row label="Amount">{formatPKR(payment.amount)}</Row>
              <Row label="Method">{paymentMethodLabels[payment.method]}</Row>
              <Row label="Transaction">
                <span className="inline-flex items-center gap-2">
                  {transactionLabel(payment)}
                  {payment.transactionRef && <CopyButton value={payment.transactionRef} label="transaction reference" />}
                </span>
              </Row>
              <Row label="Recorded">{formatRelativeTime(payment.createdAt)}</Row>
            </dl>
          </Section>

          <Section title="Booking">
            <dl>
              <Row label="Booking ID">
                <Link to={`/bookings/${payment.bookingId}`} className="text-brand hover:underline">
                  {payment.bookingReference}
                </Link>
              </Row>
              <Row label="Player">{payment.playerName}</Row>
              <Row label="Facility">{payment.facilityName}</Row>
              <Row label="Court">
                {payment.courtName} · {payment.sportName}
              </Row>
              <Row label="Session">
                {formatDateLabel(payment.bookingDate)}, {formatTimeRange(payment.startTime, payment.endTime)}
              </Row>
            </dl>
          </Section>

          <Section title="Payment history">
            {payment.events.length === 0 ? (
              <p className="text-sm text-text-muted">No payment activity yet.</p>
            ) : (
              <ol className="flex flex-col gap-3">
                {payment.events.map((e) => (
                  <li key={e.id} className="flex items-start gap-3">
                    <span className={['mt-1.5 h-2 w-2 shrink-0 rounded-full', toneDot[e.tone]].join(' ')} aria-hidden="true" />
                    <div>
                      <p className="text-sm text-text">{e.label}</p>
                      <p className="text-xs text-text-faint">{formatRelativeTime(e.at)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <p className="mt-2 text-xs text-text-faint">
            Payment status is reported by the payment provider. Matchify only displays it — it never marks a payment as paid on its own.
          </p>
        </div>
      )}
    </Drawer>
  );
}
