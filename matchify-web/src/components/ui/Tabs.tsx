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
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto rounded-full border border-border bg-surface p-1">
      {tabs.map((tab) => {
        const selected = value === tab.key;
        const count = counts?.[tab.key];
        return (
          <button
            key={tab.key}
            role="tab"
            aria-selected={selected}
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
