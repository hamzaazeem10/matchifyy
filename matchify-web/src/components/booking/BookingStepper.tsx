import { Check } from 'lucide-react';

export type BookingStep = 'select' | 'review' | 'payment' | 'done';

const steps: { key: BookingStep; label: string }[] = [
  { key: 'select', label: 'Choose a slot' },
  { key: 'review', label: 'Review' },
  { key: 'payment', label: 'Pay' },
  { key: 'done', label: 'Done' },
];

/** Where the player is in the flow. Completed steps get a tick, and the current one is announced to screen readers. */
export function BookingStepper({ current }: { current: BookingStep }) {
  const currentIndex = steps.findIndex((s) => s.key === current);
  return (
    <nav aria-label="Booking progress" className="rounded-full border border-border bg-surface p-2 shadow-[var(--card-shadow)]">
      <ol className="flex items-center gap-2">
        {steps.map((step, i) => {
          const complete = i < currentIndex;
          const active = i === currentIndex;
          return (
            <li key={step.key} className="flex min-w-0 flex-1 items-center gap-2" aria-current={active ? 'step' : undefined}>
              <span
                className={[
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border font-display text-sm font-semibold',
                  complete ? 'border-selected bg-selected text-on-selected' : active ? 'border-brand bg-brand text-on-brand shadow-[var(--brand-glow)]' : 'border-border bg-surface-raised text-text-faint',
                ].join(' ')}
              >
                {complete ? <Check size={14} aria-hidden="true" /> : i + 1}
              </span>
              <span className={['hidden truncate font-display text-sm uppercase tracking-wide sm:block', active ? 'font-semibold text-text' : 'text-text-muted'].join(' ')}>
                {step.label}
                {complete && <span className="sr-only"> (completed)</span>}
              </span>
              {i < steps.length - 1 && <span className={['h-0.5 flex-1 rounded-full', complete ? 'bg-brand-bright dark:bg-border' : 'bg-border'].join(' ')} aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
