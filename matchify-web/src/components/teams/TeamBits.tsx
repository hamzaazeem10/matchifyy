import { Badge } from '@/components/ui/Badge';
import type { TeamRelation, TeamStats } from '@/types';

export function TeamAvatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={['flex shrink-0 items-center justify-center rounded-xl border border-brand/20 bg-gradient-to-br from-brand/25 to-surface-raised font-display font-extrabold text-text', size === 'lg' ? 'h-16 w-16 text-xl' : 'h-11 w-11 text-sm'].join(' ')}
    >
      {initials}
    </span>
  );
}

export function TeamRelationBadge({ relation }: { relation: TeamRelation }) {
  if (relation === 'captain')
    return (
      <Badge tone="brand" dot>
        You’re the captain
      </Badge>
    );
  if (relation === 'member')
    return (
      <Badge tone="info" dot>
        You’re a member
      </Badge>
    );
  if (relation === 'invited')
    return (
      <Badge tone="warning" dot>
        Invited
      </Badge>
    );
  if (relation === 'requested')
    return (
      <Badge tone="warning" dot>
        Request pending
      </Badge>
    );
  return null;
}

export function StatsRow({ stats }: { stats: TeamStats }) {
  const winRate = stats.played > 0 ? Math.round((stats.wins / stats.played) * 100) : null;
  const items = [
    ['Played', String(stats.played)],
    ['Won', String(stats.wins)],
    ['Lost', String(stats.losses)],
    ['Drawn', String(stats.draws)],
    ['Win rate', winRate === null ? '—' : `${winRate}%`],
  ];
  return (
    <dl className="grid grid-cols-5 gap-2 text-center" aria-label="Team record">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-xl border border-border bg-surface-raised px-1 py-2.5">
          <dd className="font-display text-lg font-bold tabular-nums text-text">{value}</dd>
          <dt className="mt-0.5 text-[11px] text-text-muted">{label}</dt>
        </div>
      ))}
    </dl>
  );
}
