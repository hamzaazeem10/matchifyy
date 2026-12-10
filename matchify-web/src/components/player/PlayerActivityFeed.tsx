import { CalendarCheck, CreditCard, Star, UserPlus, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { formatRelativeTime } from '@/utils/formatters';
import type { PlayerActivityItem, PlayerActivityType } from '@/types';

const icons: Record<PlayerActivityType, LucideIcon> = {
  booking_confirmed: CalendarCheck,
  payment_completed: CreditCard,
  match_joined: Users,
  review_submitted: Star,
  team_invitation: UserPlus,
};

export function PlayerActivityFeed({ items }: { items: PlayerActivityItem[] }) {
  return (
    <Card>
      <CardHeader title="Recent activity" description="What's been happening" />
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-muted">No recent activity yet.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((item) => {
            const Icon = icons[item.type];
            return (
              <li key={item.id} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft">
                  <Icon size={15} className="text-brand" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-text">{item.description}</p>
                  <p className="mt-0.5 text-xs text-text-faint">{formatRelativeTime(item.timestamp)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
