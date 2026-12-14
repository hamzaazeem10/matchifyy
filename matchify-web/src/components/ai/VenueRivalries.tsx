import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { useLoad } from '@/hooks/useLoad';
import { aiService } from '@/services/aiService';
import type { RivalryLeaderboardRow } from '@/types';

const TIER = { casual: { label: 'Casual', tone: 'neutral' }, regular: { label: 'Regular', tone: 'info' }, top: { label: 'Top rivals', tone: 'warning' } } as const;

/**
 * The rivalry leaderboard for one venue (proposal 6.14: "visible on ground pages"): the most played active rivalries
 * between teams that met here. Shown to signed-in users only, and only when there is at least one; otherwise nothing
 * is rendered, so the venue page looks exactly as before.
 */
export function VenueRivalries({ facilityId }: { facilityId: string }) {
  const { state } = useLoad<RivalryLeaderboardRow[]>(() => aiService.rivalsLeaderboard(facilityId).catch(() => []), facilityId);
  if (state.status !== 'ready' || state.data.length === 0) return null;
  return (
    <Card aria-label="Rivalries at this venue">
      <CardHeader title="Rivalries here" description="Teams that keep meeting at this venue" />
      <ol className="flex flex-col divide-y divide-border">
        {state.data.slice(0, 5).map((b) => (
          <li key={`${b.teamA.id}-${b.teamB.id}`} className="flex flex-col gap-1 py-2.5 text-sm">
            <span className="text-text">
              <span className="mr-2 text-text-faint">{b.rank}.</span>
              {b.teamA.name} <span className="text-text-muted">vs</span> {b.teamB.name}
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <Badge tone={TIER[b.tier].tone}>{TIER[b.tier].label}</Badge>
              {b.sport} · {b.record.winsA}–{b.record.winsB}
              {b.record.draws ? ` (${b.record.draws} drawn)` : ''} · {b.played} {b.played === 1 ? 'game' : 'games'}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
