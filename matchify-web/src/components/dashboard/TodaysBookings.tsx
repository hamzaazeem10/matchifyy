import { Link } from 'react-router-dom';
import { ArrowRight, CalendarX2 } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { BookingStatusBadge } from './BookingStatusBadge';
import { formatPKR } from '@/utils/formatters';
import { todayISO } from '@/utils/slotTime';
import type { TodaysBooking } from '@/types';

interface TodaysBookingsProps {
  bookings: TodaysBooking[];
  total: number;
  remaining: number;
  /** Off for front-desk staff: no amounts, and no "create a slot" link. */
  withMoney?: boolean;
}

const columns: TableColumn<TodaysBooking>[] = [
  {
    key: 'time',
    header: 'Time',
    render: (b) => (
      <Link to={`/bookings/${b.id}`} className="font-medium text-brand hover:underline">
        {b.time}
      </Link>
    ),
  },
  { key: 'customer', header: 'Customer', render: (b) => b.customerName },
  { key: 'facility', header: 'Facility', render: (b) => b.facilityName },
  { key: 'court', header: 'Court', render: (b) => b.courtName },
  { key: 'sport', header: 'Sport', render: (b) => b.sportName },
  {
    key: 'amount',
    header: 'Amount',
    align: 'right',
    render: (b) => <span className="tabular-nums">{formatPKR(b.amount)}</span>,
  },
  {
    key: 'status',
    header: 'Status',
    render: (b) => <BookingStatusBadge status={b.status} />,
  },
];

export function TodaysBookings({ bookings, total, remaining, withMoney = true }: TodaysBookingsProps) {
  const shownColumns = withMoney ? columns : columns.filter((c) => c.key !== 'amount');
  const description =
    total === 0
      ? 'Nothing scheduled today'
      : `${total} ${total === 1 ? 'booking' : 'bookings'} today · ${remaining === 0 ? 'all sessions finished' : `${remaining} still to play`}`;

  return (
    <Card>
      <CardHeader
        title="Today's Bookings"
        description={description}
        action={
          <Link to={`/bookings?from=${todayISO()}&to=${todayISO()}`} className="flex items-center gap-1 text-sm text-brand hover:underline">
            View all
            <ArrowRight size={14} />
          </Link>
        }
      />
      {bookings.length === 0 ? (
        <div className="flex flex-col items-center py-10 text-center">
          <CalendarX2 size={26} className="mb-3 text-text-faint" />
          <p className="text-sm text-text">No bookings today</p>
          <p className="mt-1 text-xs text-text-muted">New bookings for today will show up here.</p>
          {withMoney && (
            <Link to="/slots" className="mt-4 text-sm text-brand hover:underline">
              Create a slot
            </Link>
          )}
        </div>
      ) : (
        <Table columns={shownColumns} rows={bookings} getRowKey={(b) => b.id} />
      )}
    </Card>
  );
}
