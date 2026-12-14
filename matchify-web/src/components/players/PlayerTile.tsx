import { Link } from 'react-router-dom';
import { Shield, Star } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { SkillBadge } from '@/components/matches/MatchBits';
import { sportImage } from '@/utils/sportImages';
import type { DirectoryPlayer } from '@/types';

/** One person on the Players page. The whole tile opens their profile. */
export function PlayerTile({ player: p }: { player: DirectoryPlayer }) {
  return (
    <article className="lift group relative flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-[var(--card-shadow)]">
      <div className="relative h-20 overflow-hidden bg-pitch-deep" aria-hidden="true">
        <img src={sportImage(p.sports[0]?.sportId)} alt="" loading="lazy" className="h-full w-full object-cover opacity-70 transition-transform duration-500 group-hover:scale-105" />
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5">
        <Avatar name={p.name} src={p.photoUrl} size="lg" className="relative -mt-8 border-4 border-surface bg-surface-raised" />
        <h3 className="mt-2 text-base font-semibold text-text">
          <Link to={`/players/${p.id}`} className="after:absolute after:inset-0 hover:text-brand">
            {p.name}
          </Link>
        </h3>
        {p.isCaptain && (
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-brand">
            <Shield size={12} aria-hidden="true" /> Team captain
          </p>
        )}
        {p.bio && <p className="mt-2 line-clamp-2 text-sm text-text-muted">{p.bio}</p>}
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={`Sports ${p.name} plays`}>
          {p.sports.map((s) => (
            <li key={s.sportId} className="flex items-center gap-1.5 rounded-full border border-border bg-surface-raised py-0.5 pl-2.5 pr-1 text-xs text-text">
              {s.sportName} <SkillBadge level={s.level} />
            </li>
          ))}
        </ul>
        <p className="mt-auto flex items-center justify-between gap-3 pt-4 text-xs text-text-muted">
          <span>
            {p.matchesPlayed} {p.matchesPlayed === 1 ? 'match' : 'matches'} played
          </span>
          <span className="flex items-center gap-1">
            {p.rating === null ? (
              'No reviews yet'
            ) : (
              <>
                <Star size={12} className="fill-current text-warning" aria-hidden="true" />
                <span className="sr-only">Average review</span> {p.rating.toFixed(1)} ({p.reviewsCount})
              </>
            )}
          </span>
        </p>
      </div>
    </article>
  );
}
