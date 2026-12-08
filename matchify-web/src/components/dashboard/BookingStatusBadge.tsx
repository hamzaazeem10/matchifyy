import { Badge } from '@/components/ui/Badge';
import type { BookingStatus } from '@/types';

const statusConfig: Record<BookingStatus, { label: string; tone: 'brand' | 'warning' | 'info' | 'danger' }> = {
  confirmed: { label: 'Confirmed', tone: 'info' },
  pending: { label: 'Pending', tone: 'warning' },
  completed: { label: 'Completed', tone: 'brand' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const config = statusConfig[status];
  return (
    <Badge tone={config.tone} dot>
      {config.label}
    </Badge>
  );
}
