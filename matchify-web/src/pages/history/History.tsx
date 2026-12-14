import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Crown, History as HistoryIcon, Trophy, Users } from 'lucide-react';
import { AttendanceBadge } from '@/components/bookings/AttendanceBadge';
import { BookingStatusBadge } from '@/components/dashboard/BookingStatusBadge';
import { AnimatedStatCard } from '@/components/ui/AnimatedStatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { bookingService } from '@/services/bookingService';
import { matchService } from '@/services/matchService';
import { tournamentService } from '@/services/tournamentService';
import { formatPKR, formatTimeRange } from '@/utils/formatters';
import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails, RecentMatchView, TournamentHistoryItem } from '@/types';

type TabKey = 'matches' | 'tournaments' | 'bookings';
const tabs: { key: TabKey; label: string }[] = [
  { key: 'matches', label: 'Matches' },
  { key: 'tournaments', label: 'Tournaments' },
  { key: 'bookings', label: 'Bookings' },
];
const PAGE = 15;

const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};
const monthOf = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

/** Finished one way or another: played, or cancelled. What's still ahead belongs to My bookings. */
const isPast = (b: BookingWithDetails) => b.status === 'completed' || b.status === 'cancelled' || hasTimePassed(b.booking_date, b.end_time);

function resultOf(t: TournamentHistoryItem): { text: string; tone: 'brand' | 'neutral' | 'info' | 'danger' } {
  if (t.champion) return { text: 'Champions', tone: 'brand' };
  if (t.status === 'cancelled') return { text: 'Cancelled', tone: 'danger' };
  if (t.status === 'registration') return { text: 'Registered', tone: 'info' };
  if (t.status === 'in_progress') return { text: 'Under way', tone: 'info' };
  return { text: t.lastRound ? `Reached ${t.lastRound.toLowerCase()}` : 'Took part', tone: 'neutral' };
}

interface Row {
  key: string;
  date: string;
  sportId: string;
  sportName: string;
  title: string;
  path?: string;
  lines: string[];
  side: ReactNode;
}

const matchRow = ({ match: m, attendance }: RecentMatchView): Row => ({
  key: m.id, date: m.date, sportId: m.sportId, sportName: m.sportName, title: m.title, path: `/matches/${m.id}`,
  lines: [`${longDate(m.date)}, ${formatTimeRange(m.startTime, m.endTime)}`, `${m.sportName} at ${m.facilityName}, ${m.courtName}`],
  side: <AttendanceBadge state={attendance} />,
});

const tournamentRow = (t: TournamentHistoryItem): Row => {
  const r = resultOf(t);
  return {
    key: `${t.id}-${t.teamId}`, date: t.startDate, sportId: t.sportId, sportName: t.sportName, title: t.name, path: `/tournaments/${t.id}`,
    lines: [
      `${longDate(t.startDate)} · ${t.sportName} at ${t.facilityName}`,
      `With ${t.teamName}${t.played > 0 ? ` · ${t.won} won, ${t.lost} lost${t.drawn > 0 ? `, ${t.drawn} drawn` : ''}` : ''}`,
    ],
    side: (
      <Badge tone={r.tone}>
        {t.champion && <Crown size={12} aria-hidden="true" />} {r.text}
      </Badge>
    ),
  };
};

const bookingRow = (b: BookingWithDetails): Row => ({
  key: b.id, date: b.booking_date, sportId: b.sportName, sportName: b.sportName, title: `${b.facilityName}, ${b.courtName}`,
  lines: [`${longDate(b.booking_date)}, ${formatTimeRange(b.start_time, b.end_time)}`, `${b.sportName} · ${formatPKR(b.total_amount)} · ${b.reference}`],
  side: <BookingStatusBadge status={b.status} />,
});

/** Everything a player has done on Matchify: matches played, tournaments entered and past bookings, newest first. */
export function History() {
  const { user } = useAuth();
  const [tab, setTab] = useState<TabKey>('matches');
  const [sport, setSport] = useState('all');
  const [shown, setShown] = useState(PAGE);
  const { state, reload } = useLoad(async () => {
    const [matches, tournaments, bookings] = await Promise.all([matchService.listPlayerMatches(user!.id, user!, 500), tournamentService.historyOf(user!.id, user!), bookingService.listForPlayer(user!)]);
    return { matches, tournaments, bookings: bookings.filter(isPast) };
  }, user?.id ?? '');

  const rows = useMemo<Record<TabKey, Row[]> | null>(
    () => (state.status === 'ready' ? { matches: state.data.matches.map(matchRow), tournaments: state.data.tournaments.map(tournamentRow), bookings: state.data.bookings.map(bookingRow) } : null),
    [state]
  );
  const sports = useMemo(() => (rows ? [...new Set(Object.values(rows).flatMap((list) => list.map((r) => r.sportName)))].sort() : []), [rows]);
  const list = rows ? rows[tab].filter((r) => sport === 'all' || r.sportName === sport) : [];
  const visible = list.slice(0, shown);
  const months = [...new Set(visible.map((r) => monthOf(r.date)))];

  function choose(next: TabKey) {
    setTab(next);
    setShown(PAGE);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">History</h1>
        <p className="mt-1 text-sm text-text-muted">Your matches, tournaments and past bookings, newest first.</p>
      </div>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load your history" onRetry={reload} />
      ) : !rows || state.status !== 'ready' ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading history">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <AnimatedStatCard label="Matches played" target={state.data.matches.length} icon={Users} helperText="All time" />
            <AnimatedStatCard label="Tournaments" target={state.data.tournaments.length} icon={Trophy} helperText="Entered with a team" />
            <AnimatedStatCard label="Titles" target={state.data.tournaments.filter((t) => t.champion).length} icon={Crown} helperText="Tournaments won" />
            <AnimatedStatCard label="Sessions booked" target={state.data.bookings.filter((b) => b.status === 'completed').length} icon={CalendarCheck} helperText="Completed bookings" />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Tabs tabs={tabs} value={tab} onChange={choose} counts={{ matches: rows.matches.length, tournaments: rows.tournaments.length, bookings: rows.bookings.length }} label="History" />
            <div className="w-full sm:w-48">
              <Select
                aria-label="Sport"
                value={sport}
                onChange={(e) => {
                  setSport(e.target.value);
                  setShown(PAGE);
                }}
              >
                <option value="all">All sports</option>
                {sports.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {list.length === 0 ? (
            <EmptyState
              icon={HistoryIcon}
              title={sport === 'all' ? 'Nothing here yet' : `No ${sport.toLowerCase()} here`}
              description={
                sport !== 'all'
                  ? 'Choose another sport, or show all of them.'
                  : tab === 'matches'
                    ? 'Matches show here once they’ve been played.'
                    : tab === 'tournaments'
                      ? 'Tournaments your teams enter show here, with how they went.'
                      : 'Bookings move here once the session is over or cancelled.'
              }
              action={
                sport !== 'all' ? (
                  <Button variant="secondary" onClick={() => setSport('all')}>
                    Show all sports
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {months.map((month) => (
                <section key={month} aria-label={month}>
                  <h2 className="mb-3 text-lg text-text">{month}</h2>
                  <ol className="stagger relative flex flex-col gap-3 border-l-2 border-border pl-5">
                    {visible
                      .filter((r) => monthOf(r.date) === month)
                      .map((r) => (
                        <li key={r.key} className="relative">
                          <span aria-hidden="true" className="absolute -left-[1.6rem] top-5 h-2.5 w-2.5 rounded-full border-2 border-ink bg-brand" />
                          <article className="flex items-start justify-between gap-4 rounded-2xl border border-border bg-surface p-4">
                            <div className="min-w-0">
                              <h3 className="text-sm font-semibold text-text">
                                {r.path ? (
                                  <Link to={r.path} className="hover:text-brand hover:underline">
                                    {r.title}
                                  </Link>
                                ) : (
                                  r.title
                                )}
                              </h3>
                              {r.lines.map((line) => (
                                <p key={line} className="mt-0.5 text-xs text-text-muted">
                                  {line}
                                </p>
                              ))}
                            </div>
                            <div className="shrink-0">{r.side}</div>
                          </article>
                        </li>
                      ))}
                  </ol>
                </section>
              ))}
              <div className="flex flex-col items-center gap-3">
                <p className="text-xs text-text-muted" aria-live="polite">
                  Showing {visible.length} of {list.length}
                </p>
                {list.length > visible.length && (
                  <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                    Show more
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
