import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { useScrollFade } from '@/hooks/useScrollFade';
import type { BookingCounts, BookingStatus } from '@/types';

const tabs: { key: BookingStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

interface BookingStatusTabsProps {
  value: BookingStatus | 'all';
  counts?: BookingCounts;
  onChange: (value: BookingStatus | 'all') => void;
}

export function BookingStatusTabs({ value, counts, onChange }: BookingStatusTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(listRef);

  useEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !selected) return;
    const left = selected.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft || left + selected.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollTo?.({ left: Math.max(0, left - 16), behavior: 'smooth' });
    }
  }, [value]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex((t) => t.key === value);
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next]!.key);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Filter bookings by status"
      onKeyDown={onKeyDown}
      className={['scrollbar-none flex gap-1 relative overflow-x-auto rounded-xl border border-border bg-surface p-1', fade].join(' ')}
    >
      {tabs.map((tab) => {
        const selected = value === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            className={[
              'flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm transition-colors',
              selected ? 'bg-brand-soft font-medium text-brand' : 'text-text-muted hover:bg-surface-raised hover:text-text',
            ].join(' ')}
          >
            {tab.label}
            {counts && (
              <span className={['rounded-full px-1.5 text-xs tabular-nums', selected ? 'bg-brand text-on-brand' : 'bg-surface-raised'].join(' ')}>
                {counts[tab.key]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
