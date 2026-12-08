import { Card, CardHeader } from '@/components/ui/Card';
import { formatPKR } from '@/utils/formatters';
import type { AnalyticsReport } from '@/types';

export function SportPerformanceCard({ sports }: { sports: AnalyticsReport['sports'] }) {
  return (
    <Card>
      <CardHeader title="Sports" description="Share of bookings and revenue by sport" />
      {sports.length === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">No bookings in this period.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {sports.map((s) => (
            <li key={s.sportId}>
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <span className="text-sm text-text">{s.name}</span>
                <span className="text-xs tabular-nums text-text-muted">
                  {s.bookings} {s.bookings === 1 ? 'booking' : 'bookings'} · {formatPKR(s.revenue)} · {s.share}%
                </span>
              </div>
              <div role="progressbar" aria-label={`${s.name} share of bookings`} aria-valuenow={Math.round(s.share)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-border">
                <div className="h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${s.share}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function CustomersCard({ customers }: { customers: AnalyticsReport['customers'] }) {
  const total = customers.newPlayers + customers.returningPlayers;
  const newShare = total > 0 ? (customers.newPlayers / total) * 100 : 0;

  return (
    <Card>
      <CardHeader title="Customers" description="New players made their first-ever booking in this period" />
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">No players booked in this period.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-border bg-surface-raised p-3">
              <p className="text-xs text-text-muted">New players</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-brand">{customers.newPlayers}</p>
            </div>
            <div className="rounded-xl border border-border bg-surface-raised p-3">
              <p className="text-xs text-text-muted">Returning players</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums text-info">{customers.returningPlayers}</p>
            </div>
          </div>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-info/40" role="img" aria-label={`${Math.round(newShare)}% of players are new`}>
            <div className="bg-brand" style={{ width: `${newShare}%` }} />
          </div>

          <h3 className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Most active players</h3>
          <ol className="flex flex-col divide-y divide-border">
            {customers.topPlayers.map((p, i) => (
              <li key={p.playerId} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm text-text">
                  <span className="mr-2 text-text-faint tabular-nums">{i + 1}.</span>
                  {p.name}
                </span>
                <span className="text-xs tabular-nums text-text-muted">
                  {p.bookings} {p.bookings === 1 ? 'booking' : 'bookings'} · {formatPKR(p.spent)}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}
