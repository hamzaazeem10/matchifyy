import { ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { Card } from './Card';
import type { DashboardStat } from '@/types';

export function StatCard({ label, value, change, helperText, icon: Icon }: DashboardStat) {
  return (
    <Card padding="md" className="group relative flex flex-col gap-4 overflow-hidden">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-brand transition-transform duration-300 group-hover:scale-x-100" />
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-text-muted">{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-text-muted transition-colors not-dark:border-brand/20 not-dark:bg-brand-soft not-dark:text-brand group-hover:border-brand group-hover:bg-brand group-hover:text-on-brand">
          <Icon size={16} strokeWidth={2} />
        </span>
      </div>

      <div>
        <p className="font-display text-[34px] font-bold text-text tabular-nums leading-none">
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
