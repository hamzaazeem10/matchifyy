import { BarChart3, Clock, RotateCcw, TrendingUp, Wallet } from 'lucide-react';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatPKR } from '@/utils/formatters';
import type { PaymentSummary } from '@/types';

interface PaymentSummaryCardsProps {
  summary: PaymentSummary | null;
  error: boolean;
  onRetry: () => void;
}

export function PaymentSummaryCards({ summary, error, onRetry }: PaymentSummaryCardsProps) {
  if (error) return <ErrorState title="We couldn't load your earnings" onRetry={onRetry} />;

  if (!summary) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5" role="status" aria-busy="true" aria-label="Loading earnings">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-32" />
        ))}
      </div>
    );
  }

  return (
    <section aria-label="Earnings summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <AnimatedStatCard label="Revenue today" target={summary.revenueToday} format={formatPKR} icon={Wallet} helperText="Paid sessions today" />
      <AnimatedStatCard label="This week" target={summary.revenueWeek} format={formatPKR} icon={TrendingUp} helperText="Monday to today" />
      <AnimatedStatCard label="This month" target={summary.revenueMonth} format={formatPKR} icon={BarChart3} helperText="Month to date" />
      <AnimatedStatCard label="Pending" target={summary.pendingAmount} format={formatPKR} icon={Clock} helperText={`${summary.pendingCount} awaiting payment`} />
      <AnimatedStatCard label="Refunded" target={summary.refundedAmount} format={formatPKR} icon={RotateCcw} helperText={`${summary.refundedCount} ${summary.refundedCount === 1 ? 'refund' : 'refunds'}`} />
    </section>
  );
}
