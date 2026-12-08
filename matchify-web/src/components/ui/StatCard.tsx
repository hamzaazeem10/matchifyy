import { ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { Card } from './Card';
import type { DashboardStat } from '@/types';

export function StatCard({ label, value, change, helperText, icon: Icon }: DashboardStat) {
  return (
    <Card padding="md" className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-text-muted">{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft">
          <Icon size={17} className="text-brand" strokeWidth={1.9} />
        </span>
      </div>

      <div>
        <p className="font-display text-[26px] font-bold text-text tabular-nums leading-none">
          {value}
        </p>

        {change && (
          <p
            className={[
              'mt-2 flex items-center gap-1 text-xs font-medium',
              change.direction === 'up' ? 'text-brand' : 'text-danger',
            ].join(' ')}
          >
            {change.direction === 'up' ? (
              <ArrowUpRight size={13} />
            ) : (
              <ArrowDownRight size={13} />
            )}
            {change.value}
          </p>
        )}

        {helperText && !change && (
          <p className="mt-2 text-xs text-text-faint">{helperText}</p>
        )}
      </div>
    </Card>
  );
}
