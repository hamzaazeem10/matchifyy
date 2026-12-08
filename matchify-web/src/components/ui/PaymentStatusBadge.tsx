import { Badge } from '@/components/ui/Badge';
import type { PaymentStatus } from '@/types';

const statusConfig: Record<PaymentStatus, { label: string; tone: 'brand' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  paid: { label: 'Paid', tone: 'brand' },
  pending: { label: 'Payment Pending', tone: 'warning' },
  failed: { label: 'Payment Failed', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'info' },
  void: { label: 'Not charged', tone: 'neutral' },
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const config = statusConfig[status];
  return (
    <Badge tone={config.tone} dot>
      {config.label}
    </Badge>
  );
}
