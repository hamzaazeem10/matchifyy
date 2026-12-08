import { Badge } from '@/components/ui/Badge';
import { statusInfo } from '@/utils/tournament';
import type { TournamentSummary } from '@/types';

export function TournamentStatusBadge({ tournament }: { tournament: Pick<TournamentSummary, 'status' | 'registrationOpen'> }) {
  const { label, tone } = statusInfo(tournament);
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}
