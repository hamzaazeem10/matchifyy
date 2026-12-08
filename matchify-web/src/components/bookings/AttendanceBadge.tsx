import { Badge } from '@/components/ui/Badge';
import type { AttendanceState } from '@/types';

const config: Record<AttendanceState, { label: string; tone: 'neutral' | 'brand' | 'danger' | 'warning' }> = {
  upcoming: { label: 'Upcoming', tone: 'neutral' },
  present: { label: 'Present', tone: 'brand' },
  absent: { label: 'Absent', tone: 'danger' },
  not_marked: { label: 'Not marked', tone: 'warning' },
};

export function AttendanceBadge({ state }: { state: AttendanceState }) {
  return (
    <Badge tone={config[state].tone} dot>
      {config[state].label}
    </Badge>
  );
}
