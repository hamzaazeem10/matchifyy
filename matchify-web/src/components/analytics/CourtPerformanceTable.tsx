import { useState } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { Button } from '@/components/ui/Button';
import { formatPKR } from '@/utils/formatters';
import type { CourtPerformance } from '@/types';

const TOP = 8;

const columns: TableColumn<CourtPerformance>[] = [
  {
    key: 'court',
    header: 'Court',
    render: (c) => (
      <div>
        <p className="text-sm text-text">{c.name}</p>
        <p className="text-xs text-text-faint">
          {c.sportName} · {c.facilityName}
        </p>
      </div>
    ),
  },
  { key: 'bookings', header: 'Bookings', align: 'right', render: (c) => <span className="tabular-nums">{c.bookings}</span> },
  { key: 'revenue', header: 'Revenue', align: 'right', render: (c) => <span className="tabular-nums">{formatPKR(c.revenue)}</span> },
  {
    key: 'utilization',
    header: 'Utilization',
    align: 'right',
    render: (c) => (
      <div className="flex items-center justify-end gap-2">
        <div role="progressbar" aria-label={`${c.name} utilization`} aria-valuenow={Math.round(c.utilization)} aria-valuemin={0} aria-valuemax={100} className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-border sm:block">
          <div className="h-full rounded-full bg-brand" style={{ width: `${c.utilization}%` }} />
        </div>
        <span className="w-12 text-right tabular-nums">{c.utilization}%</span>
      </div>
    ),
  },
];

export function CourtPerformanceTable({ courts }: { courts: CourtPerformance[] }) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? courts : courts.slice(0, TOP);

  return (
    <Card>
      <CardHeader title="Court performance" description="Ranked by bookings. Utilization is booked hours out of bookable hours." />
      {courts.length === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">No courts match these filters.</p>
      ) : (
        <>
          <Table columns={columns} rows={rows} getRowKey={(c) => c.courtId} />
          {courts.length > TOP && (
            <div className="mt-4 flex justify-center">
              <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
                {showAll ? `Show top ${TOP}` : `Show all ${courts.length} courts`}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
