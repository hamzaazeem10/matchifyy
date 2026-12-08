import { Link } from 'react-router-dom';
import { CalendarCheck, CalendarClock, Clock, Percent, Wallet } from 'lucide-react';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { formatPKR } from '@/utils/formatters';
import type { OwnerDashboardStats } from '@/types';

/** `withMoney` is off for front-desk staff, who don't see revenue. */
export function OwnerStatCards({ stats, withMoney = true }: { stats: OwnerDashboardStats; withMoney?: boolean }) {
  return (
    <section aria-label="Today at a glance" className={['grid grid-cols-1 gap-4 sm:grid-cols-2', withMoney ? 'xl:grid-cols-5' : 'xl:grid-cols-4'].join(' ')}>
      {withMoney && <AnimatedStatCard label="Today's Revenue" target={stats.revenueToday} format={formatPKR} icon={Wallet} helperText={`Yesterday: ${formatPKR(stats.revenueYesterday)}`} />}
      <AnimatedStatCard label="Today's Bookings" target={stats.bookingsToday} icon={CalendarCheck} helperText={`Yesterday: ${stats.bookingsYesterday}`} />
      <AnimatedStatCard label="Available Slots" target={stats.availableSlotsToday} icon={CalendarClock} helperText="Still open today" />
      <AnimatedStatCard
        label="Occupancy Rate"
        target={Math.round(stats.occupancyToday)}
        format={(n) => `${n}%`}
        icon={Percent}
        helperText={`${stats.bookedSlotsToday} of ${stats.bookableSlotsToday} slots booked`}
      />
      {/* Needs the owner's attention, so the whole card is a shortcut to the pending requests. */}
      <Link to="/bookings?status=pending" className="block rounded-2xl transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        <AnimatedStatCard label="Pending Requests" target={stats.pendingRequests} icon={Clock} helperText="Awaiting your confirmation" />
      </Link>
    </section>
  );
}
