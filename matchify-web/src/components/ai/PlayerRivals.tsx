import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { useLoad } from '@/hooks/useLoad';
import { aiService } from '@/services/aiService';
import { formatDateLabel } from '@/utils/formatters';
import type { PlayerRival } from '@/types';

const TIER = { casual: { label: 'Casual', tone: 'neutral' }, regular: { label: 'Regular', tone: 'info' }, top: { label: 'Top rival', tone: 'warning' } } as const;

/**
 * Player-vs-player rivals (proposal 6.14): people you played against on the other side of saved pickup-match teams.
 * Read-only; rendered only when there is at least one, so the Rivals page is otherwise unchanged.
 */
export function PlayerRivals() {
  const { state } = useLoad<PlayerRival[]>(() => aiService.playerRivals().catch(() => []), 'player-rivals');
  if (state.status !== 'ready' || state.data.length === 0) return null;
  return (
    <Card aria-label="Player rivals">
      <CardHeader title="Player rivals" description="Players you keep meeting on the other team in pickup matches" />
      <ul className="flex flex-col divide-y divide-border">
        {state.data.map((r) => (
          <li key={r.player.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <Link to={`/players/${r.player.id}`} className="font-medium text-text hover:underline">
                {r.player.name}
              </Link>
              <Badge tone={TIER[r.tier].tone}>{TIER[r.tier].label}</Badge>
              {r.mutual && <Badge tone="brand">Rated each other</Badge>}
            </span>
            <span className="text-xs text-text-muted">
              {r.sport} · {r.played} {r.played === 1 ? 'game' : 'games'} · last {formatDateLabel(r.lastPlayed)}
              {r.active ? '' : ' · inactive'}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
