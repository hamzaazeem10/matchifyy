import { Link } from 'react-router-dom';
import { Card, CardHeader } from '@/components/ui/Card';
import type { QuickAction } from '@/types';

interface QuickActionsProps {
  actions: QuickAction[];
}

export function QuickActions({ actions }: QuickActionsProps) {
  return (
    <Card>
      <CardHeader title="Quick Actions" />
      <div className="grid grid-cols-2 gap-3">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <Link
              key={action.id}
              to={action.path}
              className="flex flex-col items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 transition-colors hover:bg-surface-hover"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-soft">
                <Icon size={17} className="text-brand" strokeWidth={1.9} />
              </span>
              <span className="text-sm text-text">{action.label}</span>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
