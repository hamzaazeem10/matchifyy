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
    <nav aria-label="Booking progress">
      <ol className="flex items-center gap-2">
        {steps.map((step, i) => {
          const complete = i < currentIndex;
          const active = i === currentIndex;
          return (
            <li key={step.key} className="flex min-w-0 flex-1 items-center gap-2" aria-current={active ? 'step' : undefined}>
              <span
                className={[
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                  complete ? 'border-brand bg-brand text-ink' : active ? 'border-brand bg-brand-soft text-brand' : 'border-border bg-surface-raised text-text-faint',
                ].join(' ')}
              >
                {complete ? <Check size={14} aria-hidden="true" /> : i + 1}
              </span>
              <span className={['hidden truncate text-sm sm:block', active ? 'font-medium text-text' : 'text-text-muted'].join(' ')}>
                {step.label}
                {complete && <span className="sr-only"> (completed)</span>}
              </span>
              {i < steps.length - 1 && <span className="h-px flex-1 bg-border" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
