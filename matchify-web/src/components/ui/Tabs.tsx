import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { useScrollFade } from '@/hooks/useScrollFade';

interface TabItem<T extends string> {
  key: T;
  label: string;
}

interface TabsProps<T extends string> {
  tabs: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  counts?: Partial<Record<T, number>>;
  label: string;
}

export function Tabs<T extends string>({ tabs, value, onChange, counts, label }: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(listRef);

  // On a narrow screen the row scrolls sideways: keep the selected tab in view.
  useEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !selected) return;
    const left = selected.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft || left + selected.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollTo?.({ left: Math.max(0, left - 16), behavior: 'smooth' });
    }
  }, [value]);

  // Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern).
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
      aria-label={label}
      onKeyDown={onKeyDown}
      className={['scrollbar-none flex gap-1 relative overflow-x-auto rounded-full border border-border bg-surface p-1', fade].join(' ')}
    >
      {tabs.map((tab) => {
        const selected = value === tab.key;
        const count = counts?.[tab.key];
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            className={[
              'flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors',
              selected ? 'bg-selected text-on-selected shadow-[var(--brand-glow)]' : 'text-text-muted hover:bg-surface-raised hover:text-text',
            ].join(' ')}
          >
            {tab.label}
            {count !== undefined && (
              <span className={['rounded-full px-1.5 text-xs tabular-nums', selected ? 'bg-surface text-brand dark:bg-brand dark:text-on-brand' : 'bg-surface-raised text-text-muted'].join(' ')}>{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
