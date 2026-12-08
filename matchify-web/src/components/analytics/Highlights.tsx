import type { AnalyticsReport } from '@/types';

/** Plain facts read straight off the data below. These are not predictions or recommendations. */
export function Highlights({ report }: { report: AnalyticsReport }) {
  const { busiestHour, busiestDay, topCourt, topSport } = report.highlights;
  const items = [
    { label: 'Busiest hour', value: busiestHour },
    { label: 'Busiest day', value: busiestDay },
    { label: 'Most booked court', value: topCourt },
    { label: 'Most popular sport', value: topSport },
  ].filter((i): i is { label: string; value: string } => !!i.value);

  if (items.length === 0) return null;

  return (
    <section aria-label="Highlights" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-2xl border border-border bg-surface px-4 py-3">
          <p className="text-xs text-text-muted">{item.label}</p>
          <p className="mt-1 text-sm font-semibold text-text">{item.value}</p>
        </div>
      ))}
    </section>
  );
}
