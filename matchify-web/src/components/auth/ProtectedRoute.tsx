import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Unauthorized } from '@/pages/errors/Unauthorized';
import type { RoleName } from '@/types';

/**
 * UX-level guard only. The backend must independently authorise every request —
 * hiding a route in the browser is not a security boundary.
 */
export function ProtectedRoute() {
  const { user } = useAuth();
  const location = useLocation();
  // After signing in, back to the whole address: "/discover/12?date=2026-12-12" keeps its day.
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  return <Outlet />;
}

export function RoleRoute({ allow }: { allow: RoleName[] }) {
  const { user } = useAuth();
  if (!user || !allow.includes(user.role)) return <Unauthorized />;
  return <Outlet />;
}
