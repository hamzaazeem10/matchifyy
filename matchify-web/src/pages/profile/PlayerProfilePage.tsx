import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AttendanceBadge } from '@/components/bookings/AttendanceBadge';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { ReliabilityCard } from '@/components/profile/ReliabilityCard';
import { ReviewModal, ReviewsSection } from '@/components/profile/ReviewParts';
import { SkillBadge } from '@/components/matches/MatchBits';
import { TeamCard } from '@/components/teams/TeamCard';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { profileService } from '@/services/profileService';
import { formatDateLabel, formatTimeRange, getInitials } from '@/utils/formatters';
import { roleLabels } from '@/utils/roles';
import type { PlayerProfile } from '@/types';

type State = { id: string; status: 'ready'; profile: PlayerProfile } | { id: string; status: 'notfound' | 'error' };

const back = (
  <Link to="/matches" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> Back
  </Link>
);

export function PlayerProfilePage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reviewing, setReviewing] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    profileService
      .getProfile(id, user)
      .then((profile) => active && setState({ id, status: 'ready', profile }))
      .catch((err) => active && setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, user, attempt]);

  const current = state?.id === id ? state : null;

  if (!current) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading profile">
        {back}
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (current.status !== 'ready') {
    return (
      <div className="flex flex-col gap-6">
        {back}
        {current.status === 'notfound' ? (
          <ErrorState title="Player not found" description="This profile may not exist, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this profile" onRetry={() => { setState(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const p = current.profile;

  return (
    <div className="flex flex-col gap-6">
      {back}

      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-border bg-surface-raised font-display text-xl font-bold text-text" aria-hidden="true">
            {getInitials(p.name)}
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl text-text">{p.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone="brand">{p.role ? roleLabels[p.role] : 'Player'}</Badge>
              {p.isSelf && <Badge>This is you</Badge>}
            </div>
            <p className="mt-2 text-xs text-text-muted">Member since {new Date(p.memberSince).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</p>
          </div>
        </div>

        {p.skills.length > 0 && (
          <div className="mt-5 border-t border-border pt-4">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Sports and level</h2>
            <ul className="flex flex-wrap gap-2" aria-label="Sports and skill level">
              {p.skills.map((s) => (
                <li key={s.sportId} className="flex items-center gap-2 rounded-full border border-border bg-surface-raised py-1 pl-3 pr-1.5 text-sm text-text">
                  {s.sportName} <SkillBadge level={s.level} />
                </li>
              ))}
            </ul>
          </div>
        )}

        <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-border pt-4">
          {[
            ['Matches played', String(p.stats.matchesPlayed)],
            ['Attendance', p.stats.attendanceRate === null ? '—' : `${p.stats.attendanceRate}%`],
            ['Teams', String(p.stats.teamsCount)],
          ].map(([label, value]) => (
            <div key={label}>
              <dd className="font-display text-xl font-bold tabular-nums text-text">{value}</dd>
              <dt className="text-xs text-text-muted">{label}</dt>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Recent matches" description="Their last few played matches, and whether they turned up" />
            {p.recentMatches.length === 0 ? (
              <p className="text-sm text-text-muted">No matches played yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {p.recentMatches.map(({ match: m, attendance }) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <Link to={`/matches/${m.id}`} className="block truncate text-sm text-text hover:text-brand">
                        {m.title}
                      </Link>
                      <p className="text-xs text-text-muted">
                        {m.sportName} · {formatDateLabel(m.date)}, {formatTimeRange(m.startTime, m.endTime)}
                      </p>
                    </div>
                    <AttendanceBadge state={attendance} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {p.teams.length > 0 && (
            <section aria-label="Teams">
              <h2 className="mb-3 text-lg text-text">Teams</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {p.teams.map((t) => (
                  <TeamCard key={t.id} team={t} />
                ))}
              </div>
            </section>
          )}

          <ReviewsSection reviews={p.reviews} summary={p.reviewSummary} eligibility={p.canReview} isSelf={p.isSelf} onWrite={() => setReviewing(true)} />
        </div>

        <aside aria-label="Reliability score">
          <ReliabilityCard reliability={p.reliability} />
        </aside>
      </div>

      {reviewing && (
        <ReviewModal
          playerName={p.name}
          onClose={() => setReviewing(false)}
          onSubmit={async (rating, comment) => {
            if (!user) return;
            await profileService.createReview(user, p.id, { rating, comment });
            toast({ title: 'Review posted', description: `Thanks for rating ${p.name}.`, tone: 'success' });
            setAttempt((a) => a + 1);
          }}
        />
      )}
    </div>
  );
}
