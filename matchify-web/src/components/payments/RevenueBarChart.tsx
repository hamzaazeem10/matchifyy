import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatPKR } from '@/utils/formatters';
import type { DailyRevenuePoint, RevenueRange } from '@/types';

interface RevenueBarChartProps {
  range: RevenueRange;
  onRangeChange: (range: RevenueRange) => void;
  data: DailyRevenuePoint[] | null;
  error: boolean;
  onRetry: () => void;
}

const ranges: { key: RevenueRange; label: string }[] = [
  { key: 'past7', label: 'Last 7 days' },
  { key: 'next7', label: 'Next 7 days' },
];

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: DailyRevenuePoint }[] }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-lg border border-border bg-surface-raised px-3 py-2 shadow-lg">
      <p className="text-xs text-text-muted">{point.label}</p>
      <p className="text-sm font-semibold tabular-nums text-text">{formatPKR(point.revenue)}</p>
      <p className="text-xs text-text-faint">
        {point.payments} {point.payments === 1 ? 'payment' : 'payments'}
      </p>
    </div>
  );
}

export function RevenueBarChart({ range, onRangeChange, data, error, onRetry }: RevenueBarChartProps) {
  const total = data?.reduce((sum, p) => sum + p.revenue, 0) ?? 0;
  const description = range === 'past7' ? 'Paid sessions over the last 7 days' : 'Already paid for upcoming sessions';

  return (
    <Card>
      <CardHeader
        title="Revenue"
        description={data ? `${description} · ${formatPKR(total)}` : description}
        action={
          <div role="group" aria-label="Revenue period" className="flex gap-1 rounded-lg border border-border bg-surface-raised p-0.5">
            {ranges.map((r) => (
              <button
                key={r.key}
                onClick={() => onRangeChange(r.key)}
                aria-pressed={range === r.key}
                className={[
                  'rounded-md px-3 py-1.5 text-xs transition-colors',
                  range === r.key ? 'bg-brand-soft font-medium text-brand' : 'text-text-muted hover:text-text',
                ].join(' ')}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />
      {error ? (
        <ErrorState title="We couldn't load the revenue chart" onRetry={onRetry} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : total === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center text-center">
          <p className="text-sm text-text">No paid sessions in this period</p>
          <p className="mt-1 text-xs text-text-muted">Revenue appears here once players pay for bookings.</p>
        </div>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 3" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }} />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }}
              />
              <Tooltip cursor={{ fill: 'var(--color-surface-raised)' }} content={<ChartTooltip />} />
              <Bar dataKey="revenue" fill="var(--color-brand)" radius={[6, 6, 0, 0]} animationDuration={800} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
