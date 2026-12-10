import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="relative flex flex-col items-center overflow-hidden rounded-3xl border border-border bg-surface px-6 py-16 text-center">
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-border" preserveAspectRatio="none" viewBox="0 0 400 200"><g fill="none" stroke="currentColor" strokeWidth="1"><line x1="200" y1="0" x2="200" y2="200" /><circle cx="200" cy="100" r="46" /></g></svg>
      <div className="relative mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-brand text-on-brand shadow-[0_10px_24px_-10px_var(--color-brand)]">
        <Icon className="h-7 w-7" strokeWidth={1.9} />
      </div>
      <h2 className="relative mb-1.5 text-xl font-semibold uppercase text-text">{title}</h2>
      <p className="relative max-w-sm text-sm leading-relaxed text-text-muted">{description}</p>
      {action && <div className="relative mt-5">{action}</div>}
    </div>
  );
}
