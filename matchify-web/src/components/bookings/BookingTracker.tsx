import { Check, X } from 'lucide-react';
import type { BookingLifecycle, LifecycleStep } from '@/types';
import { trackerTime } from '@/utils/bookingLifecycle';

interface BookingTrackerProps {
  lifecycle: BookingLifecycle;
  /** 'auto': a vertical list on phones, a horizontal track from the sm breakpoint up. 'vertical' always (drawers). */
  layout?: 'auto' | 'vertical';
}

type Item =
  | { kind: 'step'; step: LifecycleStep }
  | { kind: 'exception'; label: string; at: string | null };

/** The steps to draw: those reached, then how the booking ended (if it left the pipeline), then the ones to come. */
function itemsOf(lifecycle: BookingLifecycle): Item[] {
  if (!lifecycle.exception) return lifecycle.steps.map((step) => ({ kind: 'step', step }));
  const reached = lifecycle.steps.filter((s) => s.state === 'done' || s.state === 'current');
  return [
    ...reached.map((step): Item => ({ kind: 'step', step })),
    { kind: 'exception', label: lifecycle.exception.label, at: lifecycle.exception.at },
  ];
}

function Marker({ item }: { item: Item }) {
  const base = 'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2';
  if (item.kind === 'exception') {
    return (
      <span className={`${base} border-danger bg-danger text-on-brand`}>
        <X size={14} strokeWidth={3} aria-hidden="true" />
      </span>
    );
  }
  switch (item.step.state) {
    case 'done':
      return (
        <span className={`${base} border-brand bg-brand text-on-brand`}>
          <Check size={14} strokeWidth={3} aria-hidden="true" />
        </span>
      );
    case 'current':
      return (
        <span className={`${base} border-brand bg-surface`}>
          <span className="h-2.5 w-2.5 rounded-full bg-brand motion-safe:animate-pulse" aria-hidden="true" />
        </span>
      );
    case 'skipped':
      return <span className={`${base} border-dashed border-border bg-surface`} aria-hidden="true" />;
    default:
      return <span className={`${base} border-border bg-surface`} aria-hidden="true" />;
  }
}

function stateText(item: Item): string {
  if (item.kind === 'exception') return 'Ended';
  return { done: 'Done', current: 'Current step', upcoming: 'Not yet', skipped: 'Skipped' }[item.step.state];
}

/**
 * The booking tracker, like an order tracker: each stage of the booking with the time it was reached. Used on the
 * player's bookings and in the venue's booking drawer, so both see the same progress.
 */
export function BookingTracker({ lifecycle, layout = 'auto' }: BookingTrackerProps) {
  const items = itemsOf(lifecycle);
  const horizontal = layout === 'auto';
  return (
    <div>
      <ol
        aria-label="Booking progress"
        className={horizontal ? 'flex flex-col gap-0 sm:flex-row sm:items-start' : 'flex flex-col gap-0'}
      >
        {items.map((item, i) => {
          const last = i === items.length - 1;
          const label = item.kind === 'step' ? item.step.label : item.label;
          const at = item.kind === 'step' ? item.step.at : item.at;
          const muted = item.kind === 'step' && (item.step.state === 'upcoming' || item.step.state === 'skipped');
          const current = item.kind === 'step' && item.step.state === 'current';
          const lineDone = item.kind === 'step' && item.step.state === 'done';
          return (
            <li
              key={item.kind === 'step' ? item.step.key : 'exception'}
              aria-current={current ? 'step' : undefined}
              className={['relative flex gap-3 pb-4 last:pb-0', horizontal ? 'sm:flex-1 sm:flex-col sm:items-center sm:gap-2 sm:pb-0 sm:text-center' : ''].join(' ')}
            >
              {!last && (
                <span
                  aria-hidden="true"
                  className={[
                    'absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-0.5',
                    horizontal ? 'sm:left-[calc(50%+14px)] sm:top-[13px] sm:h-0.5 sm:w-[calc(100%-28px)]' : '',
                    lineDone ? 'bg-brand' : 'bg-border',
                  ].join(' ')}
                />
              )}
              <Marker item={item} />
              <div className={['min-w-0 pt-0.5', horizontal ? 'sm:px-1 sm:pt-0' : ''].join(' ')}>
                <p
                  className={[
                    'text-sm leading-tight',
                    item.kind === 'exception' ? 'font-semibold text-danger' : current ? 'font-semibold text-text' : muted ? 'text-text-faint' : 'text-text',
                  ].join(' ')}
                >
                  {label}
                  <span className="sr-only"> ({stateText(item)})</span>
                </p>
                {at ? (
                  <p className="mt-0.5 text-xs tabular-nums text-text-muted">
                    <time dateTime={at}>{trackerTime(at)}</time>
                  </p>
                ) : item.kind === 'step' && item.step.state === 'skipped' ? (
                  <p className="mt-0.5 text-xs text-text-faint">Not recorded</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-text-muted" role="status">
        {lifecycle.detail}
      </p>
    </div>
  );
}
