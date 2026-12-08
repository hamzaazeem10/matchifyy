import { StatCard } from '@/components/ui/StatCard';
import { useCountUp } from '@/hooks/useCountUp';
import type { DashboardStat } from '@/types';

interface AnimatedStatCardProps extends Omit<DashboardStat, 'value' | 'id'> {
  target: number;
  format?: (n: number) => string;
}

/** StatCard whose number counts up from 0 on mount. */
export function AnimatedStatCard({ target, format = String, label, ...rest }: AnimatedStatCardProps) {
  const value = useCountUp(target);
  return <StatCard id={label} label={label} value={format(value)} {...rest} />;
}
