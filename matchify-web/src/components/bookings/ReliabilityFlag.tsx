import { Badge } from '@/components/ui/Badge';
import { isLowReliability } from '@/utils/reliability';
import type { ReliabilityTierView } from '@/types/profile';

/** A warning for the owner, shown only for players whose reliability is below the threshold (tier only, no score). */
export function ReliabilityFlag({ reliability }: { reliability?: ReliabilityTierView }) {
  if (!reliability || !isLowReliability(reliability)) return null;
  return (
    <Badge tone="danger" dot>
      Low reliability
    </Badge>
  );
}
