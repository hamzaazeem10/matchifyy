import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader } from '@/components/ui/Card';
import { formatPKR } from '@/utils/formatters';
import type { DayPoint, HourPoint, TrendPoint } from '@/types';

const axisTick = { fill: 'var(--color-text-faint)', fontSize: 12 };
const grid = <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 3" />;

function TooltipBox({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="rounded-lg border border-border bg-surface-raised px-3 py-2 shadow-lg">
      <p className="text-xs text-text-muted">{title}</p>
      {lines.map((line) => (
        <p key={line} className="text-sm tabular-nums text-text">
          {line}
        </p>
      ))}
    </div>
  );
}

export function TrendChart({ data }: { data: TrendPoint[] }) {
  const total = data.reduce((t, p) => t + p.bookings, 0);
  const cancelled = data.reduce((t, p) => t + p.cancelled, 0);
  const summary = `${total} bookings and ${cancelled} cancellations over ${data.length} ${data.length === 1 ? 'day' : 'days'}.`;
  return (
    <Card>
      <CardHeader title="Booking trend" description="Bookings per day, with cancellations stacked on top" />
      <div className="h-64 w-full" role="img" aria-label={`Booking trend. ${summary}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            {grid}
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval={data.length > 14 ? 'preserveStartEnd' : 0} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick} />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-raised)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as TrendPoint;
                return <TooltipBox title={p.label} lines={[`${p.bookings} bookings`, `${p.cancelled} cancelled`, formatPKR(p.revenue)]} />;
              }}
            />
            <Bar dataKey="bookings" stackId="a" fill="var(--color-brand)" animationDuration={800} />
            <Bar dataKey="cancelled" stackId="a" fill="var(--color-danger)" radius={[6, 6, 0, 0]} animationDuration={800} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-3 text-xs text-text-faint">{summary}</p>
    </Card>
  );
}

function PeakBars({ data, title, description, summary }: { data: { name: string; bookings: number }[]; title: string; description: string; summary: string }) {
  const max = Math.max(...data.map((d) => d.bookings));
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <div className="h-56 w-full" role="img" aria-label={`${title}. ${summary}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            {grid}
            <XAxis dataKey="name" tickLine={false} axisLine={false} tick={axisTick} interval={0} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick} />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-raised)' }}
              content={({ active, payload, label }) =>
                active && payload?.length ? <TooltipBox title={String(label)} lines={[`${payload[0].value} bookings`]} /> : null
              }
            />
            <Bar dataKey="bookings" radius={[6, 6, 0, 0]} animationDuration={800}>
              {data.map((d, i) => (
                <Cell key={i} fill={d.bookings === max && max > 0 ? 'var(--color-brand)' : 'var(--color-info)'} fillOpacity={d.bookings === max && max > 0 ? 1 : 0.45} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-3 text-xs text-text-faint">{summary}</p>
    </Card>
  );
}

export function PeakHoursChart({ data, busiest }: { data: HourPoint[]; busiest?: string }) {
  return (
    <PeakBars
      data={data.map((h) => ({ name: h.label, bookings: h.bookings }))}
      title="Peak hours"
      description="Bookings by start time, cancellations excluded"
      summary={busiest ? `Busiest hour: ${busiest}.` : 'No bookings in this period.'}
    />
  );
}

export function PeakDaysChart({ data, busiest }: { data: DayPoint[]; busiest?: string }) {
  return (
    <PeakBars
      data={data.map((d) => ({ name: d.day, bookings: d.bookings }))}
      title="Busiest days"
      description="Bookings by day of the week, cancellations excluded"
      summary={busiest ? `Busiest day: ${busiest}.` : 'No bookings in this period.'}
    />
  );
}
