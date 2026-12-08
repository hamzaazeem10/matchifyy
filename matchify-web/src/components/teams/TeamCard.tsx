import { Link } from 'react-router-dom';
import { Crown, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { TeamAvatar, TeamRelationBadge } from '@/components/teams/TeamBits';
import type { TeamSummary } from '@/types';

export function TeamCard({ team: t }: { team: TeamSummary }) {
  return (
    <Link
      to={`/teams/${t.id}`}
      className="group flex flex-col rounded-2xl border border-border bg-surface p-5 transition-all hover:-translate-y-0.5 hover:border-brand/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${t.name}, ${t.sportName}, ${t.membersCount} members`}. </span>
      <div className="flex items-start gap-3">
        <TeamAvatar name={t.name} />
        <div className="min-w-0">
          <h3 className="truncate text-[15px] text-text group-hover:text-brand">{t.name}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge tone="info">{t.sportName}</Badge>
            <TeamRelationBadge relation={t.relation} />
            {t.pendingRequestsCount > 0 && (
              <Badge tone="warning">
                {t.pendingRequestsCount} {t.pendingRequestsCount === 1 ? 'request' : 'requests'}
              </Badge>
            )}
          </div>
        </div>
      </div>
      <ul className="mt-4 flex flex-col gap-1.5 text-xs text-text-muted">
        <li className="flex items-center gap-1.5">
          <Crown size={12} /> Captain: {t.captainName}
        </li>
        <li className="flex items-center gap-1.5">
          <Users size={12} /> {t.membersCount} / {t.maxMembers} members
        </li>
      </ul>
      <p className="mt-3 text-xs text-text-faint">
        {t.stats.played} played · {t.stats.wins} won · {t.stats.losses} lost
      </p>
    </Link>
  );
}
