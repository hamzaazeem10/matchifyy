import { Link } from 'react-router-dom';
import { CheckCircle2, Clock3 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { CopyButton } from '@/components/ui/CopyButton';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { BookingOutcome, CreateBookingResult } from '@/types';

const copy: Record<BookingOutcome, { title: string; body: (facility: string, ref: string) => string; done: boolean }> = {
  confirmed: { title: 'Booking confirmed', body: (f) => `You’re all set at ${f}. See you on court!`, done: true },
  awaiting_owner: { title: 'Booking requested', body: (f) => `${f} will review and confirm your booking. We’ll notify you as soon as they do.`, done: false },
  awaiting_payment: {
    title: 'Slot held, awaiting payment',
    body: (f, ref) => `Pay by bank transfer and use ${ref} as the reference. ${f} confirms your booking once the payment is verified.`,
    done: false,
  },
};

interface ConfirmationStepProps {
  result: CreateBookingResult;
  onBookAnother: () => void;
}

export function ConfirmationStep({ result, onBookAnother }: ConfirmationStepProps) {
  const { booking, outcome } = result;
  const text = copy[outcome];
  const Icon = text.done ? CheckCircle2 : Clock3;

  return (
    <Card className="mx-auto max-w-xl text-center">
      <span className={['animate-pop ring-out relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full', text.done ? 'bg-brand-soft text-brand' : 'bg-warning-soft text-warning'].join(' ')}>
        <Icon size={28} aria-hidden="true" />
      </span>
      <h2 className="text-xl text-text" role="status">
        {text.title}
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">{text.body(booking.facilityName, booking.reference)}</p>

      <dl className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface-raised px-4 text-left">
        {[
          ['Booking ID', booking.reference],
          ['Facility', booking.facilityName],
          ['Court', `${booking.courtName} · ${booking.sportName}`],
          ['When', `${formatDateLabel(booking.booking_date)}, ${formatTimeRange(booking.start_time, booking.end_time)}`],
          ['Amount', formatPKR(booking.total_amount)],
        ].map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="flex items-center gap-2 text-right text-sm font-medium text-text">
              {value}
              {label === 'Booking ID' && <CopyButton value={booking.reference} label="booking ID" />}
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 py-2.5">
          <dt className="text-sm text-text-muted">Booking status</dt>
          <dd>
            <BookingStatusBadge status={booking.status} />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-2.5">
          <dt className="text-sm text-text-muted">Payment</dt>
          <dd>
            <PaymentStatusBadge status={booking.payment.status} />
          </dd>
        </div>
      </dl>

      <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
        <Link to="/my-bookings" className="inline-flex h-10 items-center justify-center rounded-lg bg-brand px-5 text-sm font-semibold text-on-brand hover:bg-brand-dim">
          View my bookings
        </Link>
        <Button variant="secondary" onClick={onBookAnother}>
          Book another slot
        </Button>
        <Link to="/discover" className="inline-flex h-10 items-center justify-center rounded-lg border border-border px-5 text-sm text-text hover:bg-surface-raised">
          Back to Discover
        </Link>
      </div>
    </Card>
  );
}
