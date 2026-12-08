import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'brand' | 'warning' | 'danger' | 'info';

interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-surface-raised text-text-muted border-border',
  brand: 'bg-brand-soft text-brand border-brand/20',
  warning: 'bg-warning-soft text-warning border-warning/20',
  danger: 'bg-danger-soft text-danger border-danger/20',
  info: 'bg-info-soft text-info border-info/20',
};

const dotClasses: Record<BadgeTone, string> = {
  neutral: 'bg-text-faint',
  brand: 'bg-brand',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

export function Badge({ children, tone = 'neutral', dot }: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
        toneClasses[tone],
      ].join(' ')}
    >
      {dot && <span className={['h-1.5 w-1.5 rounded-full', dotClasses[tone]].join(' ')} />}
      {children}
    </span>
  );
}
