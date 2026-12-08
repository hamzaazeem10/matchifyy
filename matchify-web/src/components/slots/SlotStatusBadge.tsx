import { Badge } from '@/components/ui/Badge';
import type { SlotStatus } from '@/types';

const config: Record<SlotStatus, { label: string; tone: 'brand' | 'info' | 'neutral' }> = {
  available: { label: 'Available', tone: 'brand' },
  booked: { label: 'Booked', tone: 'info' },
  blocked: { label: 'Blocked', tone: 'neutral' },
};

export function SlotStatusBadge({ status }: { status: SlotStatus }) {
  return (
    <Badge tone={config[status].tone} dot>
      {config[status].label}
    </Badge>
  );
}
