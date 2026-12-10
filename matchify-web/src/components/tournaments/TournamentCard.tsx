import { Link } from 'react-router-dom';
import { CalendarDays, MapPin, Trophy, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { TournamentStatusBadge } from '@/components/tournaments/TournamentBits';
import { dateRange } from '@/utils/tournament';
import type { TournamentSummary } from '@/types';
import { sportImage } from '@/utils/sportImages';

export function TournamentCard({ tournament: t }: { tournament: TournamentSummary }) {
  return (
    <Link
      to={`/tournaments/${t.id}`}
      className="group flex flex-col overflow-hidden rounded-3xl border border-border bg-surface p-2 transition-all hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-22px_rgba(11,13,7,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {/* Read first, so the link's name starts with what it is; the card's own text follows. */}
      <span className="sr-only">{`${t.name}, ${t.sportName}`}. </span>
      <div className="relative h-32 overflow-hidden rounded-[20px] bg-pitch-deep">
        <img src={sportImage(t.sportName)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
        <Trophy aria-hidden="true" size={22} className="absolute right-3 top-3 text-[#f2c14e]" />
        <p className="absolute bottom-3 left-4 font-display text-xs font-semibold uppercase tracking-[0.18em] text-white/85">
          <span>{t.sportName}</span> · {t.format === 'league' ? 'League' : 'Knockout'}
        </p>
      </div>
      <div className="flex flex-1 flex-col px-3 pb-3 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <TournamentStatusBadge tournament={t} />
        {t.relation === 'registered' && <Badge tone="brand">Your team is in</Badge>}
        {t.relation === 'organizer' && <Badge>You’re hosting</Badge>}
      </div>
      <h3 className="mt-3 font-display text-xl font-semibold uppercase leading-tight text-text group-hover:text-brand">{t.name}</h3>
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
      </div>
    </Link>
  );
}
