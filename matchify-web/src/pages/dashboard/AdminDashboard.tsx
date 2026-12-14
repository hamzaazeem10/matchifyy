import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CalendarCheck, Users, Wallet } from 'lucide-react';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Table } from '@/components/ui/Table';
import type { TableColumn } from '@/components/ui/Table';
import { UserStatusBadge } from '@/components/admin/AdminBits';
import { useAuth } from '@/hooks/useAuth';
import { adminService } from '@/services/adminService';
import { formatPKR, formatRelativeTime } from '@/utils/formatters';
import { roleLabels } from '@/utils/roles';
import type { AdminOverview, AdminRecentUser } from '@/types';

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: AdminOverview };

const userColumns: TableColumn<AdminRecentUser>[] = [
  {
    key: 'name',
    header: 'User',
    render: (u) => (
      <div>
        <p className="text-sm text-text">{u.fullName}</p>
        <p className="text-xs text-text-faint">{u.email}</p>
      </div>
    ),
  },
  { key: 'role', header: 'Role', render: (u) => <Badge>{roleLabels[u.role]}</Badge> },
  { key: 'joined', header: 'Joined', render: (u) => formatRelativeTime(u.joinedAt) },
  { key: 'status', header: 'Status', render: (u) => <UserStatusBadge status={u.status} /> },
];

export function AdminDashboard() {
  const { user } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user) return;
    let active = true;
    adminService
      .getOverview(user)
      .then((data) => active && setState({ status: 'ready', data }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [user, attempt]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Platform overview</h1>
        <p className="mt-1 text-sm text-text-muted">Users, facilities and activity across Matchify.</p>
      </div>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load the overview" onRetry={() => { setState({ status: 'loading' }); setAttempt((a) => a + 1); }} />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading overview">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <AnimatedStatCard label="Total users" target={state.data.stats.totalUsers} format={(n) => n.toLocaleString('en-PK')} icon={Users} helperText={state.data.stats.newUsersThisWeek !== undefined ? `${state.data.stats.newUsersThisWeek} new this week` : 'Players, captains, owners and admins'} />
            <AnimatedStatCard label="Facilities" target={state.data.stats.totalFacilities} icon={Building2} helperText={`${state.data.stats.pendingFacilities ?? state.data.pendingFacilities.length} awaiting approval`} />
            <AnimatedStatCard
              label="Bookings this month"
              target={state.data.stats.bookingsThisMonth}
              format={(n) => n.toLocaleString('en-PK')}
              icon={CalendarCheck}
              helperText={`${state.data.stats.activeMatches} open matches · ${state.data.stats.openTournaments} tournaments`}
            />
            <AnimatedStatCard label="Payments this month" target={state.data.stats.platformRevenue} format={formatPKR} icon={Wallet} helperText="Paid bookings and late-cancellation shares, all facilities" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title="Recent sign-ups"
                description="Newest accounts on the platform"
                action={
                  <Link to="/admin/users" className="text-sm text-brand hover:underline">
                    All users
                  </Link>
                }
              />
              <Table columns={userColumns} rows={state.data.recentUsers} getRowKey={(u) => u.id} />
            </Card>

            <Card>
              <CardHeader title="Facilities awaiting approval" description={`${state.data.stats.pendingFacilities ?? state.data.pendingFacilities.length} pending`} />
              {state.data.pendingFacilities.length === 0 ? (
                <p className="py-8 text-center text-sm text-text-muted">Nothing to review right now.</p>
              ) : (
                <>
                  <ul className="flex flex-col gap-3">
                    {state.data.pendingFacilities.map((f) => (
                      <li key={f.id} className="rounded-xl border border-border bg-surface-raised p-3.5">
                        <p className="text-sm font-medium text-text">{f.name}</p>
                        <p className="mt-0.5 text-xs text-text-muted">
                          {f.ownerName} · {f.city}
                        </p>
                        <p className="mt-0.5 text-xs text-text-faint">Submitted {formatRelativeTime(f.submittedAt)}</p>
                      </li>
                    ))}
                  </ul>
                  <Link to="/admin/facilities" className="mt-4 inline-block text-sm text-brand hover:underline">
                    Review applications
                  </Link>
                </>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
