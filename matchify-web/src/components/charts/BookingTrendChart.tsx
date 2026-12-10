import { useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Card, CardHeader } from '@/components/ui/Card';
import type { BookingTrendPoint, BookingTrendRange } from '@/types';

interface BookingTrendChartProps {
  data: Record<BookingTrendRange, BookingTrendPoint[]>;
}

const rangeOptions: { value: BookingTrendRange; label: string }[] = [
  { value: '7d', label: '7 Days' },
  { value: '30d', label: '30 Days' },
  { value: '3m', label: '3 Months' },
];

function TrendTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { value: number }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-surface-raised px-3 py-2 shadow-lg">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="text-sm font-semibold text-text tabular-nums">
        {payload[0].value} bookings
      </p>
    </div>
  );
}

export function BookingTrendChart({ data }: BookingTrendChartProps) {
  const [range, setRange] = useState<BookingTrendRange>('7d');
  const activeData = data[range];

  return (
    <Card>
      <CardHeader
        title="Booking Trends"
        description="Bookings received over time"
        action={
          <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-raised p-1">
            {rangeOptions.map((option) => (
              <button
                key={option.value}
                onClick={() => setRange(option.value)}
                className={[
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  range === option.value
                    ? 'bg-brand text-on-brand'
                    : 'text-text-muted hover:text-text',
                ].join(' ')}
              >
                {option.label}
              </button>
            ))}
          </div>
        }
      />
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={activeData} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid stroke="var(--color-border)" vertical={false} />
            <XAxis
              dataKey="label"
              stroke="var(--color-text-faint)"
              tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }}
              tickLine={false}
              axisLine={{ stroke: 'var(--color-border)' }}
            />
            <YAxis
              stroke="var(--color-text-faint)"
              tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              width={32}
            />
            <Tooltip content={<TrendTooltip />} cursor={{ fill: 'var(--color-surface-hover)' }} />
            <Bar dataKey="bookings" fill="var(--color-brand)" radius={[6, 6, 0, 0]} maxBarSize={40} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
