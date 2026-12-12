import { ReliabilityFlag } from '@/components/bookings/ReliabilityFlag';
import type { ReliabilityTierView } from '@/types/profile';
import { Card } from '@/components/ui/Card';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { Button } from '@/components/ui/Button';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { BookingWithDetails } from '@/types';

interface BookingsListProps {
  /** Reliability by player id, to flag players who often don't turn up. */
  reliability?: Record<string, ReliabilityTierView>;
  bookings: BookingWithDetails[];
  onOpen: (booking: BookingWithDetails) => void;
  busy?: boolean;
}

export function BookingsList({ bookings, onOpen, busy, reliability }: BookingsListProps) {
  const columns: TableColumn<BookingWithDetails>[] = [
    {
      key: 'ref',
      header: 'Booking',
      render: (b) => (
        <button onClick={() => onOpen(b)} className="font-medium text-brand hover:underline" aria-label={`Open booking ${b.reference}`}>
          {b.reference}
        </button>
      ),
    },
    {
      key: 'player',
      header: 'Player',
      render: (b) => (
        <div>
          <p className="text-sm text-text">{b.player_name}</p>
          <p className="text-xs text-text-faint">{b.playerPhone}</p>
          <ReliabilityFlag reliability={reliability?.[b.player_id]} />
        </div>
      ),
    },
    {
      key: 'where',
      header: 'Court',
      render: (b) => (
        <div>
          <p className="text-sm text-text">
            {b.courtName} · {b.sportName}
          </p>
          <p className="text-xs text-text-faint">{b.facilityName}</p>
        </div>
      ),
    },
    {
      key: 'when',
      header: 'Date & time',
      render: (b) => (
        <div>
          <p className="text-sm text-text">{formatDateLabel(b.booking_date)}</p>
          <p className="text-xs text-text-faint">{formatTimeRange(b.start_time, b.end_time)}</p>
        </div>
      ),
    },
    { key: 'amount', header: 'Amount', align: 'right', render: (b) => <span className="tabular-nums">{formatPKR(b.total_amount)}</span> },
    { key: 'status', header: 'Booking', render: (b) => <BookingStatusBadge status={b.status} /> },
    { key: 'payment', header: 'Payment', render: (b) => <PaymentStatusBadge status={b.payment.status} /> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (b) => (
        <Button size="sm" variant="secondary" onClick={() => onOpen(b)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <div aria-busy={busy} className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
      {/* Desktop / tablet: table */}
      <Card className="hidden md:block">
        <Table columns={columns} rows={bookings} getRowKey={(b) => b.id} />
      </Card>

      {/* Mobile: one card per booking, rather than a table squeezed onto a phone */}
      <ul className="flex flex-col gap-3 md:hidden">
        {bookings.map((b) => (
          <li key={b.id}>
            <button onClick={() => onOpen(b)} className="w-full rounded-2xl border border-border bg-surface p-4 text-left transition-colors hover:bg-surface-hover">
              <span className="sr-only">Open booking </span>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-brand">{b.reference}</p>
                  <p className="mt-0.5 text-sm text-text">{b.player_name}</p>
                  <ReliabilityFlag reliability={reliability?.[b.player_id]} />
                </div>
                <span className="text-sm font-medium tabular-nums text-text">{formatPKR(b.total_amount)}</span>
              </div>
              <p className="mt-2 text-xs text-text-muted">
                {b.courtName} · {b.sportName} · {b.facilityName}
              </p>
              <p className="mt-0.5 text-xs text-text-muted">
                {formatDateLabel(b.booking_date)} · {formatTimeRange(b.start_time, b.end_time)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <BookingStatusBadge status={b.status} />
                <PaymentStatusBadge status={b.payment.status} />
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
