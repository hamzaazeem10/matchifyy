import { useEffect, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { aiService, DAY_NAMES, hourLabel } from '@/services/aiService';
import { formatDateLabel } from '@/utils/formatters';
import { combineForecasts as combine } from '@/utils/ai';
import type { DemandForecast } from '@/types';

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6 AM – 10 PM starts
const SHORT_DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The demand forecast for an owner's facilities: the next week, a day-by-hour heat map, and busy days ahead. */
export function DemandForecastCard({ facilityId, names }: { facilityId?: string; names: Record<string, string> }) {
  const [state, setState] = useState<{ key: string; data: DemandForecast[] | null } | null>(null);
  const key = facilityId ?? 'all';

  useEffect(() => {
    let active = true;
    aiService
      .demand(facilityId, 7)
      .then((data) => active && setState({ key, data }))
      .catch(() => active && setState({ key, data: null }));
    return () => {
      active = false;
    };
  }, [facilityId, key]);

  const view = useMemo(() => (state?.data ? combine(state.data) : null), [state]);
  const current = state?.key === key ? state : null;

  if (current && !current.data) return null; // the rest of Analytics still works
  const forecasts = current?.data ?? [];
  const surges = forecasts.filter((f) => f.surgeTomorrow);
  const fromModel = forecasts.some((f) => f.source === 'model');
  const total = view ? Math.round(view.days.reduce((t, d) => t + d.expected, 0)) : 0;
  const busiest = view?.days.reduce<(typeof view.days)[number] | null>((a, d) => (!a || d.expected > a.expected ? d : a), null);

  return (
    <Card aria-label="Demand forecast">
      <CardHeader
        title="Demand forecast"
        description="Expected bookings for the next 7 days, and when slots usually fill"
        action={<TrendingUp size={16} className="text-brand" aria-hidden="true" />}
      />
      {!current || !view ? (
        <Skeleton className="h-48" />
      ) : view.days.length === 0 ? (
        <p className="text-sm text-text-muted">No upcoming slots to forecast. Add slots on the Schedule and the forecast appears here.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {surges.length > 0 && (
            <ul className="flex flex-col gap-2">
              {surges.map((f) => (
                <li key={f.facilityId} className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-2.5 text-sm text-warning">
                  Busy day tomorrow{names[f.facilityId] ? ` at ${names[f.facilityId]}` : ''}: about {Math.round(f.expectedTomorrow)} bookings against {f.typicalPerDay} on a usual day. Consider extra slots, staff or peak pricing.
                </li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-text-muted">Expected bookings</p>
              <p className="font-display text-2xl font-bold text-text">{total}</p>
            </div>
            <div>
              <p className="text-xs text-text-muted">Busiest day</p>
              <p className="text-sm text-text">{busiest ? `${formatDateLabel(busiest.date)} (about ${Math.round(busiest.expected)})` : '–'}</p>
            </div>
            <div>
              <p className="text-xs text-text-muted">Busiest times</p>
              <p className="text-sm text-text">{view.top.map((c) => `${SHORT_DAY[c.dow]} ${hourLabel(c.hour)}`).join(', ') || '–'}</p>
            </div>
          </div>

          <div tabIndex={0} className="relative overflow-x-auto">
            <table className="w-full border-separate border-spacing-0.5 text-[10px]" aria-label="How likely a slot is to be booked, by day and hour">
              <thead>
                <tr>
                  <th scope="col" className="w-10">
                    <span className="sr-only">Day</span>
                  </th>
                  {HOURS.map((h) => (
                    <th key={h} scope="col" className="px-0.5 font-normal text-text-faint">
                      <span aria-hidden="true">{h % 3 === 0 ? hourLabel(h).replace(' ', '') : ''}</span>
                      <span className="sr-only">{hourLabel(h)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5, 6, 7].map((dow) => (
                  <tr key={dow}>
                    <th scope="row" className="pr-1 text-left font-normal text-text-muted">
                      {SHORT_DAY[dow]}
                    </th>
                    {HOURS.map((h) => {
                      const score = view.heat.get(`${dow}|${h}`);
                      const label = score === undefined ? `${DAY_NAMES[dow]} ${hourLabel(h)}: no slots` : `${DAY_NAMES[dow]} ${hourLabel(h)}: ${Math.round(score * 100)}% likely to be booked`;
                      return (
                        <td key={h} title={label} aria-label={label} className="h-5 min-w-5 rounded-sm border border-border/40" style={{ background: score === undefined ? 'transparent' : `color-mix(in srgb, var(--color-brand) ${Math.round(10 + score * 85)}%, transparent)` }} />
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-xs text-text-faint">
            <Badge tone={fromModel ? 'brand' : 'neutral'}>{fromModel ? 'AI forecast' : 'From your booking history'}</Badge>
            {fromModel ? 'Matchify’s demand model, trained on bookings across the platform and updated weekly.' : 'Each day and hour’s booking rate over the last 8 weeks.'}
          </p>
        </div>
      )}
    </Card>
  );
}
