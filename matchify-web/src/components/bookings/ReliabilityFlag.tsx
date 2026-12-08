import { Badge } from '@/components/ui/Badge';
import { isLowReliability } from '@/utils/reliability';
import type { ReliabilityBreakdown } from '@/types';

/** A warning for the owner, shown only for players whose reliability is below the threshold. */
export function ReliabilityFlag({ reliability }: { reliability?: ReliabilityBreakdown }) {
  if (!reliability || !isLowReliability(reliability)) return null;
  return (
    <Badge tone="danger" dot>
      Low reliability<span className="sr-only"> ({reliability.score} out of 100)</span>
    </Badge>
  );
}
