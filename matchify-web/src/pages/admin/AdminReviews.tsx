import { useMemo, useState } from 'react';
import { Search, SearchX } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StarRating } from '@/components/ui/StarRating';
import { Switch } from '@/components/ui/Switch';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { adminService } from '@/services/adminService';
import { formatRelativeTime } from '@/utils/formatters';
import type { AdminReviewList, AdminReviewRow } from '@/types';

export function AdminReviews() {
  const { user: admin } = useAuth();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'facility' | 'player'>('all');
  const [lowOnly, setLowOnly] = useState(false);
  const [page, setPage] = useState(1);
  const debounced = useDebouncedValue(search, 300);
  const [removing, setRemoving] = useState<AdminReviewRow | null>(null);

  const key = useMemo(() => JSON.stringify({ debounced, kind, lowOnly, page }), [debounced, kind, lowOnly, page]);
  const { state, reload } = useLoad<{ key: string; list: AdminReviewList }>(async () => {
    if (!admin) throw new Error('Not signed in');
    return { key, list: await adminService.listReviews({ search: debounced, kind, maxRating: lowOnly ? 2 : undefined, page, pageSize: 10 }, admin) };
  }, key);
  const data = state.status === 'ready' ? state.data : null;
  const filtered = search !== '' || kind !== 'all' || lowOnly;

  const columns: TableColumn<AdminReviewRow>[] = [
    { key: 'kind', header: 'Type', render: (r) => <Badge tone={r.kind === 'facility' ? 'info' : 'neutral'}>{r.kind === 'facility' ? 'Facility' : 'Player'}</Badge> },
    { key: 'subject', header: 'About', render: (r) => <span className="text-sm text-text">{r.subjectName}</span> },
    { key: 'by', header: 'By', render: (r) => r.reviewerName },
    { key: 'rating', header: 'Rating', render: (r) => <StarRating rating={r.rating} size={13} /> },
    { key: 'comment', header: 'Comment', render: (r) => (r.comment ? <p className="max-w-xs text-sm text-text-muted">{r.comment}</p> : <span className="text-text-faint">No comment</span>) },
    { key: 'when', header: 'When', render: (r) => formatRelativeTime(r.createdAt) },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="secondary" onClick={() => setRemoving(r)} aria-label={`Remove ${r.reviewerName}'s review of ${r.subjectName}`}>
          Remove
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Review moderation</h1>
        <p className="mt-1 text-sm text-text-muted">Facility and player reviews. Removing one recalculates the rating or score it fed.</p>
      </div>

      <Card padding="sm" className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[1fr_12rem_14rem]">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by name or comment…"
            aria-label="Search reviews"
            className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
        <Select value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setPage(1); }} aria-label="Filter by type">
          <option value="all">All reviews</option>
          <option value="facility">Facility reviews</option>
          <option value="player">Player reviews</option>
        </Select>
        <Switch label="Low ratings only (2★ or less)" checked={lowOnly} onChange={(v) => { setLowOnly(v); setPage(1); }} />
      </Card>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load reviews" onRetry={reload} />
      ) : !data ? (
        <Skeleton className="h-96" aria-busy="true" aria-label="Loading reviews" />
      ) : data.list.total === 0 ? (
        <EmptyState icon={SearchX} title="No reviews match" description="Try different filters." action={filtered ? <Button variant="secondary" onClick={() => { setSearch(''); setKind('all'); setLowOnly(false); }}>Clear filters</Button> : undefined} />
      ) : (
        <>
          <p className="text-sm text-text-muted" aria-live="polite">
            {data.list.total} {data.list.total === 1 ? 'review' : 'reviews'}
          </p>
          <Card padding="none" className={data.key === key ? '' : 'opacity-60'}>
            <Table columns={columns} rows={data.list.data} getRowKey={(r) => `${r.kind}-${r.id}`} />
          </Card>
          <Pagination page={data.list.page} totalPages={data.list.totalPages} total={data.list.total} pageSize={data.list.pageSize} onPageChange={setPage} itemLabel="reviews" />
        </>
      )}

      <ConfirmDialog
        open={!!removing}
        title="Remove this review?"
        description={removing ? `${removing.reviewerName}’s ${removing.rating}-star review of ${removing.subjectName} will be deleted for good, and ${removing.kind === 'facility' ? 'the facility’s average rating' : 'the player’s reliability score'} will be recalculated without it.` : ''}
        confirmLabel="Remove review"
        cancelLabel="Keep review"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing || !admin) return;
          try {
            await adminService.removeReview(admin, removing);
            toast({ title: 'Review removed', tone: 'success' });
            reload();
          } catch (err) {
            toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
          }
        }}
      />
    </div>
  );
}
