import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader } from '@/components/ui/Card';
import { formatPKR } from '@/utils/formatters';
import type { PlayerPerformancePoint } from '@/types';

function PerformanceTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { payload: PlayerPerformancePoint }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-lg border border-border bg-surface-raised px-3 py-2 shadow-lg">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="text-sm font-semibold text-text">{point.games} games</p>
      <p className="text-xs text-text-muted tabular-nums">{formatPKR(point.spent)} spent</p>
    </div>
  );
}

export function PlayerPerformanceChart({ data }: { data: PlayerPerformancePoint[] }) {
  const total = data.reduce((sum, p) => sum + p.games, 0);
  return (
    <Card>
      <CardHeader title="Games played" description={`Last ${data.length} months · ${total} games`} />
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 3" />
            <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--color-text-faint)', fontSize: 12 }} />
            <Tooltip cursor={{ fill: 'var(--color-surface-raised)' }} content={<PerformanceTooltip />} />
            <Bar dataKey="games" fill="var(--color-brand)" radius={[6, 6, 0, 0]} animationDuration={800} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
