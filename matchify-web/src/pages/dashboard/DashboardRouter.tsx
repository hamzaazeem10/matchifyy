import { lazy } from 'react';
import { useAuth } from '@/hooks/useAuth';

const OwnerDashboard = lazy(() => import('@/pages/dashboard/Dashboard').then((m) => ({ default: m.Dashboard })));
const PlayerDashboard = lazy(() =>
  import('@/pages/dashboard/PlayerDashboard').then((m) => ({ default: m.PlayerDashboard }))
);
const AdminDashboard = lazy(() =>
  import('@/pages/dashboard/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);

/** Same /dashboard URL, different experience per role. */
export function DashboardRouter() {
  const { user } = useAuth();
  switch (user?.role) {
    case 'ground_owner':
    case 'facility_staff':
      return <OwnerDashboard />;
    case 'admin':
      return <AdminDashboard />;
    default:
      return <PlayerDashboard />;
  }
}
