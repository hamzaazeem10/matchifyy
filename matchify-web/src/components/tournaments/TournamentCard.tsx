import { Link } from 'react-router-dom';
import { CalendarDays, MapPin, Trophy, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { TournamentStatusBadge } from '@/components/tournaments/TournamentBits';
import { dateRange } from '@/utils/tournament';
import type { TournamentSummary } from '@/types';

export function TournamentCard({ tournament: t }: { tournament: TournamentSummary }) {
  return (
    <Link
      to={`/tournaments/${t.id}`}
      className="group flex flex-col rounded-2xl border border-border bg-surface p-5 transition-all hover:-translate-y-0.5 hover:border-brand/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${t.name}, ${t.sportName}`}. </span>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{t.sportName}</Badge>
        <TournamentStatusBadge tournament={t} />
        {t.relation === 'registered' && <Badge tone="brand">Your team is in</Badge>}
        {t.relation === 'organizer' && <Badge>You’re hosting</Badge>}
      </div>
      <h3 className="mt-3 text-[15px] text-text group-hover:text-brand">{t.name}</h3>
      <ul className="mt-2 flex flex-col gap-1.5 text-xs text-text-muted">
        <li className="flex items-center gap-1.5">
          <MapPin size={12} /> {t.facilityName} · {t.area}, {t.region}
        </li>
        <li className="flex items-center gap-1.5">
          <CalendarDays size={12} /> {dateRange(t.startDate, t.endDate)}
        </li>
        <li className="flex items-center gap-1.5">
          <Users size={12} /> {t.teamsCount} / {t.maxTeams} teams · {t.format === 'league' ? 'League' : 'Knockout'}
        </li>
      </ul>
      {t.championName && (
        <p className="mt-4 flex items-center gap-1.5 text-xs font-medium text-warning">
          <Trophy size={13} /> Champions: {t.championName}
        </p>
      )}
    </Link>
  );
}
