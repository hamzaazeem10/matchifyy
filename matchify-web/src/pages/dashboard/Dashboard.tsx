import { useEffect, useState } from 'react';
import { RevenueChart } from '@/components/charts/RevenueChart';
import { BookingTrendChart } from '@/components/charts/BookingTrendChart';
import { OwnerStatCards } from '@/components/dashboard/OwnerStatCards';
import { TodaysBookings } from '@/components/dashboard/TodaysBookings';
import { RecentActivity } from '@/components/dashboard/RecentActivity';
import { QuickActions } from '@/components/dashboard/QuickActions';
import { OwnerFacilities } from '@/components/dashboard/OwnerFacilities';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageHero } from '@/components/ui/PageHero';
import { sportImage } from '@/utils/sportImages';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { dashboardService } from '@/services/dashboardService';
import { quickActions, staffQuickActions } from '@/data/dashboardData';
import type { OwnerDashboardData } from '@/types';

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: OwnerDashboardData };

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function Dashboard() {
  const { user } = useAuth();
  const firstName = (user?.full_name ?? 'there').split(' ')[0];
  const isStaff = user?.role === 'facility_staff';
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    dashboardService
      .getOwnerDashboard()
      .then((data) => active && setState({ status: 'ready', data }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <div className="flex flex-col gap-6">
      <PageHero
        eyebrow={isStaff ? 'Front desk' : 'Your facilities'}
        title={<>{getGreeting()}, {firstName}</>}
        subtitle={isStaff ? 'Here’s today at the facilities you work at.' : 'Here’s what’s happening with your facilities today.'}
        image={sportImage('basketball')}
        actions={[
          { label: 'Open schedule', to: '/schedule', primary: true },
          { label: 'Bookings', to: '/bookings' },
        ]}
      />

      {state.status === 'error' ? (
        <ErrorState
          title="We couldn't load your dashboard"
          onRetry={() => {
            setState({ status: 'loading' });
            setAttempt((a) => a + 1);
          }}
        />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-6" role="group" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Skeleton className="h-80" />
            <Skeleton className="h-80" />
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : (
        <>
          <OwnerStatCards stats={state.data.stats} withMoney={!isStaff} />

          {/* Staff work the front desk of the venues they're given; only owners open a venue's own page. */}
          {!isStaff && <OwnerFacilities />}

          <div className={['grid grid-cols-1 gap-6', isStaff ? '' : 'xl:grid-cols-2'].join(' ')}>
            {!isStaff && <RevenueChart data={state.data.revenue} />}
            <BookingTrendChart data={state.data.bookingTrend} />
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <TodaysBookings bookings={state.data.todaysBookings.items} total={state.data.todaysBookings.total} remaining={state.data.todaysBookings.remaining} withMoney={!isStaff} />
            </div>
            <div className="flex flex-col gap-6">
              <QuickActions actions={isStaff ? staffQuickActions : quickActions} />
              <RecentActivity activity={state.data.recentActivity} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
