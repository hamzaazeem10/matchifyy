import { Badge } from '@/components/ui/Badge';
import type { CourtStatus } from '@/types';

const statusConfig: Record<CourtStatus, { label: string; tone: 'brand' | 'warning' | 'neutral' }> = {
  active: { label: 'Active', tone: 'brand' },
  maintenance: { label: 'Maintenance', tone: 'warning' },
  inactive: { label: 'Inactive', tone: 'neutral' },
};

export function CourtStatusBadge({ status }: { status: CourtStatus }) {
  const config = statusConfig[status];
  return (
    <Badge tone={config.tone} dot>
      {config.label}
    </Badge>
  );
}
