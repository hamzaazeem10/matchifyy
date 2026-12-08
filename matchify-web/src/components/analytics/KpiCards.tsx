import { CalendarCheck, Gauge, Users, Wallet, XCircle } from 'lucide-react';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { formatPKR } from '@/utils/formatters';
import type { AnalyticsReport } from '@/types';

export function KpiCards({ report }: { report: AnalyticsReport }) {
  const { kpis, statusBreakdown } = report;
  return (
    <section aria-label="Key figures" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <AnimatedStatCard label="Total bookings" target={kpis.totalBookings} icon={CalendarCheck} helperText={`${statusBreakdown.confirmed + statusBreakdown.completed} confirmed or completed`} />
      <AnimatedStatCard label="Revenue" target={kpis.revenue} format={formatPKR} icon={Wallet} helperText="Paid bookings only" />
      <AnimatedStatCard label="Utilization" target={Math.round(kpis.utilization)} format={(n) => `${n}%`} icon={Gauge} helperText={`${kpis.bookedHours} of ${kpis.availableHours} bookable hours`} />
      <AnimatedStatCard label="Cancellation rate" target={Math.round(kpis.cancellationRate)} format={(n) => `${n}%`} icon={XCircle} helperText={`${statusBreakdown.cancelled} of ${kpis.totalBookings} cancelled`} />
      <AnimatedStatCard label="Active players" target={kpis.activePlayers} icon={Users} helperText="Booked at least once" />
    </section>
  );
}
