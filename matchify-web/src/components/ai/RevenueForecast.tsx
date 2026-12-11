import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { aiService } from '@/services/aiService';
import { formatDateLabel, formatPKR } from '@/utils/formatters';
import type { RevenueForecast } from '@/types';

/**
 * Expected booking value for the next 7 days at one venue: what's already booked, what open slots will likely add,
 * and the range between nothing more selling and everything selling, with how far off the method was last fortnight.
 * Owners and admins only; read-only.
 */
export function RevenueForecastCard({ facilityId, name }: { facilityId?: string; name?: string }) {
  const [state, setState] = useState<{ id: string; data: RevenueForecast | null } | null>(null);
  useEffect(() => {
    if (!facilityId) return;
    let active = true;
    aiService
      .revenueForecast(facilityId)
      .then((data) => active && setState({ id: facilityId, data }))
      .catch(() => active && setState({ id: facilityId, data: null }));
    return () => {
      active = false;
    };
  }, [facilityId]);

  if (!facilityId) return null;
  const current = state?.id === facilityId ? state : null;
  if (current && !current.data) return null; // a failed forecast never gets in the owner's way
  const d = current?.data;
  const peak = d ? Math.max(1, ...d.days.map((x) => x.high)) : 1;

  return (
    <Card aria-label="Revenue forecast">
      <CardHeader
        title="Revenue forecast"
        description={name ? `${name}: booking value for the next 7 days` : 'Booking value for the next 7 days'}
        action={d ? <Badge tone={d.source === 'model' ? 'brand' : 'info'}>{d.source === 'model' ? 'AI demand model' : 'From past bookings'}</Badge> : undefined}
      />
      {!d ? (
        <Skeleton className="h-32" />
      ) : d.days.length === 0 ? (
        <p className="text-sm text-text-muted">No slots are open for the next 7 days yet, so there is nothing to forecast.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <p className="text-xs uppercase tracking-[0.12em] text-text-faint">Expected</p>
              <p className="text-2xl font-semibold tabular-nums text-text">{formatPKR(d.total.expected)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.12em] text-text-faint">Already booked</p>
              <p className="text-lg font-semibold tabular-nums text-text">{formatPKR(d.total.confirmed)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.12em] text-text-faint">Range</p>
              <p className="text-lg font-semibold tabular-nums text-text">{formatPKR(d.total.low)} – {formatPKR(d.total.high)}</p>
            </div>
          </div>
          <ul className="flex flex-col gap-2" aria-label="By day">
            {d.days.map((x) => (
              <li key={x.date} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 text-sm">
                <span className="text-text">{formatDateLabel(x.date)}</span>
                <span className="relative h-2 rounded-full bg-surface-raised" aria-hidden="true">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-brand/30" style={{ width: `${(x.expected / peak) * 100}%` }} />
                  <span className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${(x.confirmed / peak) * 100}%` }} />
                </span>
                <span className="tabular-nums text-text-muted">
                  {formatPKR(x.expected)} <span className="text-text-faint">({x.bookedSlots} booked, {x.openSlots} open)</span>
                </span>
              </li>
            ))}
          </ul>
          {d.typicalPerDay !== null && <p className="text-sm text-text-muted">A usual day over the last 8 weeks brought in {formatPKR(d.typicalPerDay)} of bookings.</p>}
          <div className="rounded-2xl bg-surface-raised p-3 text-xs text-text-muted">
            <p className="font-semibold text-text">How reliable is this?</p>
            {d.backtest.status === 'evaluated' ? (
              <p className="mt-1">
                Checked on the last {d.backtest.testDays} days using only the weeks before: predicted {formatPKR(d.backtest.predicted!)} vs {formatPKR(d.backtest.actual!)} actually booked
                {d.backtest.dailyError != null && `, off by about ${Math.round(d.backtest.dailyError * 100)}% day to day`}.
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
