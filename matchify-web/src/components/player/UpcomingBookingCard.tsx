import { Link } from 'react-router-dom';
import { CalendarX2 } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { PaymentStatusBadge } from '@/components/ui/PaymentStatusBadge';
import { formatDateLabel, formatPKR, formatTime12 } from '@/utils/formatters';
import type { PlayerUpcomingBooking } from '@/types';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-sm font-medium text-text">{value}</dd>
    </div>
  );
}

export function UpcomingBookingCard({ booking }: { booking: PlayerUpcomingBooking | null }) {
  return (
    <Card className="flex flex-col">
      <CardHeader title="Upcoming booking" description="Your next reserved court" />
      {!booking ? (
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <CalendarX2 size={26} className="mb-3 text-text-faint" />
          <p className="text-sm text-text">No upcoming bookings</p>
          <p className="mt-1 text-xs text-text-muted">Book a court and it will show up here.</p>
          <Link to="/discover" className="mt-3 text-sm text-brand hover:underline">
            Find a court
          </Link>
        </div>
      ) : (
        <>
          <dl className="divide-y divide-border">
            <Row label="Facility" value={booking.facilityName} />
            <Row label="Court" value={`${booking.courtName} · ${booking.sportName}`} />
            <Row label="Date" value={formatDateLabel(booking.date)} />
            <Row label="Time" value={`${formatTime12(booking.startTime)} – ${formatTime12(booking.endTime)}`} />
            <Row label="Price" value={formatPKR(booking.price)} />
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <BookingStatusBadge status={booking.status} />
            <PaymentStatusBadge status={booking.paymentStatus} />
          </div>
          <Link to="/my-bookings" className="mt-4 text-sm text-brand hover:underline">
            View my bookings
          </Link>
        </>
      )}
    </Card>
  );
}
