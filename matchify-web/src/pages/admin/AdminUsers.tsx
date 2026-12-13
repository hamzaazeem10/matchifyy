import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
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
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { ReasonModal } from '@/components/admin/ReasonModal';
import { UserStatusBadge } from '@/components/admin/AdminBits';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { adminService } from '@/services/adminService';
import { formatRelativeTime } from '@/utils/formatters';
import { LOW_RELIABILITY_THRESHOLD } from '@/utils/reliability';
import { roleLabels } from '@/utils/roles';
import type { AdminUserList, AdminUserRow, AdminUserStatus, RoleName } from '@/types';

export function AdminUsers() {
  const { user: admin } = useAuth();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<RoleName | 'all'>('all');
  const [status, setStatus] = useState<AdminUserStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const debounced = useDebouncedValue(search, 300);
  const [suspending, setSuspending] = useState<AdminUserRow | null>(null);
  const [reinstating, setReinstating] = useState<AdminUserRow | null>(null);

  const key = useMemo(() => JSON.stringify({ debounced, role, status, page }), [debounced, role, status, page]);
  const { state, reload } = useLoad<{ key: string; list: AdminUserList }>(async () => {
    if (!admin) throw new Error('Not signed in');
    return { key, list: await adminService.listUsers({ search: debounced, role, status, page, pageSize: 10 }, admin) };
  }, key);
  const data = state.status === 'ready' ? state.data : null;
  const filtered = search !== '' || role !== 'all' || status !== 'all';

  const columns: TableColumn<AdminUserRow>[] = [
    {
      key: 'user',
      header: 'User',
      render: (u) => (
        <div>
          <p className="text-sm text-text">{u.fullName}</p>
          <p className="text-xs text-text-faint">{u.email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Role', render: (u) => <Badge>{roleLabels[u.role]}</Badge> },
    {
      key: 'joined',
      header: 'Joined',
      render: (u) => (
        <div>
          <p className="text-sm text-text">{formatRelativeTime(u.joinedAt)}</p>
          <p className="text-xs text-text-faint">{u.lastActiveAt ? `Active ${formatRelativeTime(u.lastActiveAt)}` : 'Never signed in'}</p>
        </div>
      ),
    },
    {
      key: 'activity',
      header: 'Activity',
      render: (u) =>
        u.bookingsCount === undefined ? (
          <span className="text-text-faint">—</span>
        ) : (
          <span className="text-xs text-text-muted">
            {u.bookingsCount} {u.bookingsCount === 1 ? 'booking' : 'bookings'} · {u.matchesCount ?? 0} {u.matchesCount === 1 ? 'match' : 'matches'}
          </span>
        ),
    },
    {
      key: 'reliability',
      header: 'Reliability',
      render: (u) =>
        u.reliabilityScore === undefined ? (
          <span className="text-text-faint" aria-label="Not applicable">
            —
          </span>
        ) : (
          <span className={['tabular-nums', u.reliabilityScore < LOW_RELIABILITY_THRESHOLD ? 'font-medium text-danger' : 'text-text'].join(' ')}>
            {u.reliabilityScore}
            {u.reliabilityScore < LOW_RELIABILITY_THRESHOLD && <span className="sr-only"> (low)</span>}
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => (
        <div>
          <UserStatusBadge status={u.status} />
          {u.suspension && <p className="mt-1 max-w-[16rem] text-xs text-text-faint">{u.suspension.reason}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (u) => (
        <div className="flex items-center justify-end gap-2">
          {(u.role === 'player' || u.role === 'team_captain') && (
            <Link to={`/players/${u.id}`} className="text-xs text-brand hover:underline" aria-label={`View ${u.fullName}'s profile`}>
              Profile
            </Link>
          )}
          {u.role !== 'admin' &&
            (u.status === 'active' ? (
              <Button size="sm" variant="secondary" onClick={() => setSuspending(u)} aria-label={`Suspend ${u.fullName}`}>
                Suspend
              </Button>
            ) : u.status === 'suspended' ? (
              <Button size="sm" variant="secondary" onClick={() => setReinstating(u)} aria-label={`Reinstate ${u.fullName}`}>
                Reinstate
              </Button>
            ) : null)}
        </div>
      ),
    },
  ];

  async function reinstate(u: AdminUserRow) {
    if (!admin) return;
    try {
      await adminService.setUserSuspended(admin, u.id, false);
      toast({ title: 'Account reinstated', description: u.fullName, tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Users</h1>
        <p className="mt-1 text-sm text-text-muted">Everyone on Matchify. Suspended accounts can’t sign in.</p>
      </div>

      <Card padding="sm" className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_12rem_12rem]">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by name or email…"
            aria-label="Search users"
            className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
        <Select value={role} onChange={(e) => { setRole(e.target.value as RoleName | 'all'); setPage(1); }} aria-label="Filter by role">
          <option value="all">All roles</option>
          {(Object.keys(roleLabels) as RoleName[]).map((r) => (
            <option key={r} value={r}>
              {roleLabels[r]}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value as AdminUserStatus | 'all'); setPage(1); }} aria-label="Filter by status">
          <option value="all">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="deactivated">Closed by the user</option>
        </Select>
      </Card>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load users" onRetry={reload} />
      ) : !data ? (
        <Skeleton className="h-96" aria-busy="true" aria-label="Loading users" />
      ) : data.list.total === 0 ? (
        <EmptyState icon={SearchX} title="No users match" description="Try a different name, role or status." action={filtered ? <Button variant="secondary" onClick={() => { setSearch(''); setRole('all'); setStatus('all'); }}>Clear filters</Button> : undefined} />
      ) : (
        <>
          <p className="text-sm text-text-muted" aria-live="polite">
            {data.list.total} {data.list.total === 1 ? 'user' : 'users'}
          </p>
          <Card padding="none" className={data.key === key ? '' : 'opacity-60'}>
            <Table columns={columns} rows={data.list.data} getRowKey={(u) => u.id} />
          </Card>
          <Pagination page={data.list.page} totalPages={data.list.totalPages} total={data.list.total} pageSize={data.list.pageSize} onPageChange={setPage} itemLabel="users" />
        </>
      )}

      {suspending && (
        <ReasonModal
          title={`Suspend ${suspending.fullName}?`}
          description="They won’t be able to sign in until you reinstate them. The reason is kept on their account."
          label="Reason"
          placeholder="e.g. Repeated no-shows and abusive messages"
          confirmLabel="Suspend account"
          onClose={() => setSuspending(null)}
          onSubmit={async (reason) => {
            if (!admin) return;
            await adminService.setUserSuspended(admin, suspending.id, true, reason);
            toast({ title: 'Account suspended', description: suspending.fullName, tone: 'success' });
            reload();
          }}
        />
      )}

      <ConfirmDialog
        open={!!reinstating}
        title={`Reinstate ${reinstating?.fullName ?? ''}?`}
        description="They’ll be able to sign in again, and they’ll be notified."
        confirmLabel="Reinstate account"
        cancelLabel="Go back"
        onClose={() => setReinstating(null)}
        onConfirm={() => {
          return reinstating ? reinstate(reinstating) : undefined;
        }}
      />
    </div>
  );
}
