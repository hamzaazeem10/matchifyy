import { Link } from 'react-router-dom';
import { Crown, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { TeamAvatar, TeamRelationBadge } from '@/components/teams/TeamBits';
import type { TeamSummary } from '@/types';
import { sportImage } from '@/utils/sportImages';

export function TeamCard({ team: t }: { team: TeamSummary }) {
  return (
    <Link
      to={`/teams/${t.id}`}
      className="group flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-2 transition-all hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-22px_rgba(11,13,7,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${t.name}, ${t.sportName}, ${t.membersCount} members`}. </span>
      <div className="relative h-20 overflow-hidden rounded-[20px] bg-pitch-deep">
        <img src={sportImage(t.sportName)} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-transform duration-700 group-hover:scale-105" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
      </div>
      <div className="flex flex-1 flex-col px-3 pb-3">
      <div className="-mt-7 flex items-end gap-3">
        <span className="relative rounded-2xl bg-surface p-1">
          <TeamAvatar name={t.name} />
        </span>
        <div className="min-w-0 pb-0.5">
          <h3 className="truncate font-display text-lg font-semibold uppercase leading-tight text-text group-hover:text-brand">{t.name}</h3>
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
      <p className="mt-auto flex gap-4 border-t border-border pt-3 text-xs text-text-faint">
        {t.stats.played} played · {t.stats.wins} won · {t.stats.losses} lost
      </p>
      </div>
    </Link>
  );
}
