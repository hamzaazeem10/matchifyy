import { Badge } from '@/components/ui/Badge';
import type { GroundStatus } from '@/types';

const statusConfig: Record<GroundStatus, { label: string; tone: 'brand' | 'warning' | 'neutral' }> = {
  active: { label: 'Active', tone: 'brand' },
  temporarily_closed: { label: 'Temporarily Closed', tone: 'warning' },
  inactive: { label: 'Inactive', tone: 'neutral' },
};

export function FacilityStatusBadge({ status }: { status: GroundStatus }) {
  const config = statusConfig[status];
  return (
    <Badge tone={config.tone} dot>
      {config.label}
    </Badge>
  );
}
