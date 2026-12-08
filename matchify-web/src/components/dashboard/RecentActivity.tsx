import { Card, CardHeader } from '@/components/ui/Card';
import { formatRelativeTime } from '@/utils/formatters';
import { activityIcons } from '@/data/dashboardData';
import type { ActivityItem } from '@/types';

interface RecentActivityProps {
  activity: ActivityItem[];
}

export function RecentActivity({ activity }: RecentActivityProps) {
  return (
    <Card>
      <CardHeader title="Recent Activity" description="Latest updates from your facilities" />
      {activity.length === 0 && <p className="py-6 text-center text-sm text-text-muted">No recent activity yet.</p>}
      <ul className="flex flex-col gap-4">
        {activity.map((item) => {
          const Icon = activityIcons[item.type];
          return (
            <li key={item.id} className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-raised border border-border">
                <Icon size={15} className="text-text-muted" strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="text-sm text-text leading-snug">{item.description}</p>
                <p className="mt-0.5 text-xs text-text-faint">
                  {formatRelativeTime(item.timestamp)}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
