import { useEffect, useState } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { aiService } from '@/services/aiService';
import type { DemandInsights, DemandWindow } from '@/types';

const pct = (n: number) => `${Math.round(n * 100)}%`;
const SUFFICIENCY = { none: { label: 'No history yet', tone: 'neutral' }, insufficient: { label: 'Too little history', tone: 'warning' }, limited: { label: 'Early patterns', tone: 'info' }, good: { label: 'Enough history', tone: 'brand' } } as const;

function WindowList({ title, icon, items, empty }: { title: string; icon: React.ReactNode; items: DemandWindow[]; empty: string }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-text-faint">{icon} {title}</p>
      {items.length === 0 ? (
        <p className="text-sm text-text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((w) => (
            <li key={`${w.dow}-${w.hour}`} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-text">{w.label}</span>
              <span className="tabular-nums text-text-muted">{w.booked} of {w.offered} booked</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What a venue's own past slots say: windows that are consistently full or empty, fill by sport compared with the
 * city, how much history there is, and how well the pattern predicted the last two weeks. Suggestions only.
 */
export function DemandInsightsCard({ facilityId, name }: { facilityId?: string; name?: string }) {
  const [state, setState] = useState<{ id: string; data: DemandInsights | null } | null>(null);
  useEffect(() => {
    if (!facilityId) return;
    let active = true;
    aiService
      .demandInsights(facilityId)
      .then((data) => active && setState({ id: facilityId, data }))
      .catch(() => active && setState({ id: facilityId, data: null }));
    return () => {
      active = false;
    };
  }, [facilityId]);

  if (!facilityId) return null;
  const current = state?.id === facilityId ? state : null;
  if (current && !current.data) return null; // a failed insight never gets in the owner's way
  const d = current?.data;
  const patterns = d && (d.sufficiency.level === 'limited' || d.sufficiency.level === 'good');

  return (
    <Card aria-label="Demand insights">
      <CardHeader
        title="Demand insights"
        description={name ? `${name}: what the last 8 weeks of slots show` : 'What the last 8 weeks of slots show'}
        action={d ? <Badge tone={SUFFICIENCY[d.sufficiency.level].tone}>{SUFFICIENCY[d.sufficiency.level].label}</Badge> : undefined}
      />
      {!d ? (
        <Skeleton className="h-32" />
      ) : (
        <div className="flex flex-col gap-5">
          <p className="text-sm text-text-muted">
            {d.sufficiency.note}
            {d.overallFillRate !== null && ` Overall, ${pct(d.overallFillRate)} of past slots were booked.`}
          </p>
          {patterns && (
            <div className="grid gap-5 md:grid-cols-2">
              <WindowList title="Consistently full" icon={<TrendingUp size={13} aria-hidden="true" />} items={d.busiest} empty="No window was booked 75%+ of the time." />
              <WindowList title="Often empty" icon={<TrendingDown size={13} aria-hidden="true" />} items={d.underused} empty="No window was booked 25% or less of the time." />
            </div>
          )}
          {d.bySport.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-text-faint">By sport</p>
              <ul className="flex flex-col gap-1.5 text-sm">
                {d.bySport.map((s) => (
                  <li key={s.sport} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-text">{s.sport}</span>
                    <span className="text-text-muted">
                      {pct(s.fillRate)} booked ({s.booked} of {s.offered})
                      {s.area ? ` · city average ${pct(s.area.fillRate)} across ${s.area.venues} venues` : ' · no city comparison yet'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="rounded-2xl bg-surface-raised p-3 text-xs text-text-muted">
            <p className="font-semibold text-text">How reliable is this?</p>
            {d.backtest.status === 'evaluated' ? (
              <p className="mt-1">
                Checked on the last {d.backtest.testDays} days ({d.backtest.testSlots} slots), using only the weeks before: off by {d.backtest.dailyMae!.patterns} bookings a day on average, vs {d.backtest.dailyMae!.baseline} for a flat
                average. {d.backtest.beatsBaseline ? 'The weekly pattern is a better guide than the average here.' : 'Here the weekly pattern is no better than a flat average, so treat it lightly.'}
              </p>
            ) : (
              <p className="mt-1">Not checked yet: {d.backtest.reason}.</p>
            )}
            {d.limitations.length > 0 && (
              <ul className="mt-2 list-disc pl-4">
                {d.limitations.map((l) => <li key={l}>{l}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
