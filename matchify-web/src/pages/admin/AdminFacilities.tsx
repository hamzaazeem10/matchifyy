import { useMemo, useState } from 'react';
import { Check, Search, SearchX } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { Tabs } from '@/components/ui/Tabs';
import { ApprovalBadge } from '@/components/admin/AdminBits';
import { ReasonModal } from '@/components/admin/ReasonModal';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { adminService } from '@/services/adminService';
import { formatRelativeTime } from '@/utils/formatters';
import type { AdminFacilityList, AdminFacilityRow } from '@/types';

type TabKey = 'pending' | 'all';
const HIDDEN_LABEL = { owner_inactive: 'owner account suspended or closed', removed: 'facility removed', closed: 'facility closed', no_courts: 'no active courts' } as const;
const statusLabel = { active: 'Open', temporarily_closed: 'Temporarily closed', inactive: 'Closed' } as const;

export function AdminFacilities() {
  const { user: admin } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('pending');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebouncedValue(search, 300);
  const [rejecting, setRejecting] = useState<AdminFacilityRow | null>(null);
  const [toggling, setToggling] = useState<AdminFacilityRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const key = useMemo(() => JSON.stringify({ tab, debounced, page }), [tab, debounced, page]);
  const { state, reload } = useLoad<{ key: string; list: AdminFacilityList }>(async () => {
    if (!admin) throw new Error('Not signed in');
    return { key, list: await adminService.listFacilities({ search: debounced, approval: tab === 'pending' ? 'pending' : 'all', page, pageSize: 10 }, admin) };
  }, key);
  const data = state.status === 'ready' ? state.data : null;

  const fail = (err: unknown) => toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });

  async function approve(f: AdminFacilityRow) {
    if (!admin) return;
    setBusy(f.id);
    try {
      await adminService.decideFacility(admin, f.id, 'approved');
      toast({ title: 'Facility approved', description: `${f.name} is now visible to players.`, tone: 'success' });
      reload();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  const columns: TableColumn<AdminFacilityRow>[] = [
    {
      key: 'facility',
      header: 'Facility',
      render: (f) => (
        <div>
          <p className="text-sm text-text">{f.name}</p>
          <p className="text-xs text-text-faint">{f.city}</p>
          {f.hiddenReason && <p className="mt-0.5 text-xs font-medium text-warning">Hidden from players: {HIDDEN_LABEL[f.hiddenReason]}</p>}
        </div>
      ),
    },
    { key: 'owner', header: 'Owner', render: (f) => f.ownerName },
    { key: 'courts', header: 'Courts', align: 'right', render: (f) => <span className="tabular-nums">{f.courtsCount}</span> },
    { key: 'rating', header: 'Rating', align: 'right', render: (f) => (f.reviewsCount > 0 ? <span className="tabular-nums">{f.rating.toFixed(1)} ({f.reviewsCount})</span> : <span className="text-text-faint">No reviews</span>) },
    {
      key: 'approval',
      header: 'Approval',
      render: (f) => (
        <div>
          <ApprovalBadge approval={f.approval} />
          {f.approval === 'pending' && <p className="mt-1 text-xs text-text-faint">Submitted {formatRelativeTime(f.submittedAt)}</p>}
          {f.approvalReason && <p className="mt-1 max-w-[16rem] text-xs text-text-faint">{f.approvalReason}</p>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (f) => <Badge>{statusLabel[f.status]}</Badge> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (f) =>
        f.approval === 'pending' ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" icon={<Check size={14} />} disabled={busy === f.id} onClick={() => approve(f)} aria-label={`Approve ${f.name}`}>
              Approve
            </Button>
            <Button size="sm" variant="danger" disabled={busy === f.id} onClick={() => setRejecting(f)} aria-label={`Reject ${f.name}`}>
              Reject
            </Button>
          </div>
        ) : f.approval === 'approved' ? (
          <Button size="sm" variant="secondary" onClick={() => setToggling(f)} aria-label={`${f.status === 'active' ? 'Close' : 'Reopen'} ${f.name}`}>
            {f.status === 'active' ? 'Close' : 'Reopen'}
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Facilities</h1>
        <p className="mt-1 text-sm text-text-muted">Approve new facilities before players can see or book them.</p>
      </div>

      <Tabs
        label="Facility views"
        tabs={[
          { key: 'pending', label: 'Pending approval' },
          { key: 'all', label: 'All facilities' },
        ]}
        value={tab}
        counts={data ? { pending: data.list.pendingCount } : undefined}
        onChange={(t) => {
          setTab(t);
          setPage(1);
        }}
      />

      <Card padding="sm">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by facility, owner or area…"
            aria-label="Search facilities"
            className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
      </Card>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load facilities" onRetry={reload} />
      ) : !data ? (
        <Skeleton className="h-80" aria-busy="true" aria-label="Loading facilities" />
      ) : data.list.total === 0 ? (
        <EmptyState
          icon={search ? SearchX : Check}
          title={search ? 'No facilities match' : tab === 'pending' ? 'Nothing waiting for approval' : 'No facilities'}
          description={search ? 'Try a different search.' : tab === 'pending' ? 'New facilities from owners will appear here.' : 'Facilities appear here once owners add them.'}
        />
      ) : (
        <>
          <Card padding="none" className={data.key === key ? '' : 'opacity-60'}>
            <Table columns={columns} rows={data.list.data} getRowKey={(f) => f.id} />
          </Card>
          <Pagination page={data.list.page} totalPages={data.list.totalPages} total={data.list.total} pageSize={data.list.pageSize} onPageChange={setPage} itemLabel="facilities" />
        </>
      )}

      {rejecting && (
        <ReasonModal
          title={`Reject ${rejecting.name}?`}
          description="It stays hidden from players, and the owner is told why."
          label="Reason for the owner"
          placeholder="e.g. We couldn’t verify the address."
          confirmLabel="Reject facility"
          onClose={() => setRejecting(null)}
          onSubmit={async (reason) => {
            if (!admin) return;
            await adminService.decideFacility(admin, rejecting.id, 'rejected', reason);
            toast({ title: 'Facility rejected', description: rejecting.name, tone: 'success' });
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={!!toggling}
        title={toggling?.status === 'active' ? `Close ${toggling.name}?` : `Reopen ${toggling?.name ?? ''}?`}
        description={toggling?.status === 'active' ? 'It disappears from Discover and can’t be booked until reopened. The owner is told.' : 'It becomes visible and bookable again. The owner is told.'}
        confirmLabel={toggling?.status === 'active' ? 'Close facility' : 'Reopen facility'}
        cancelLabel="Go back"
        danger={toggling?.status === 'active'}
        onClose={() => setToggling(null)}
        onConfirm={async () => {
          if (!toggling || !admin) return;
          try {
            await adminService.setFacilityStatus(admin, toggling.id, toggling.status === 'active' ? 'inactive' : 'active');
            toast({ title: toggling.status === 'active' ? 'Facility closed' : 'Facility reopened', description: toggling.name, tone: 'success' });
            reload();
          } catch (err) {
            fail(err);
          }
        }}
      />
    </div>
  );
}
