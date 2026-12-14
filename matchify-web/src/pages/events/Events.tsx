import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import { EventRow } from '@/components/events/EventRow';
import { sportsCatalog } from '@/data/sportsData';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { eventService } from '@/services/eventService';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { UpcomingEvent } from '@/types';

type Kind = 'all' | 'tournament' | 'match';
const tabs: { key: Kind; label: string }[] = [
  { key: 'all', label: 'Everything' },
  { key: 'tournament', label: 'Tournaments' },
  { key: 'match', label: 'Matches' },
];

/** Splits the list into "Under way", this week and later, keeping the order. */
function groups(events: UpcomingEvent[]): { title: string; events: UpcomingEvent[] }[] {
  const today = todayISO();
  const week = addDaysISO(today, 7);
  return [
    { title: 'Under way', events: events.filter((e) => e.date < today) },
    { title: 'Today', events: events.filter((e) => e.date === today) },
    { title: 'Next 7 days', events: events.filter((e) => e.date > today && e.date <= week) },
    { title: 'Later', events: events.filter((e) => e.date > week) },
  ].filter((g) => g.events.length > 0);
}

export function Events() {
  const { user } = useAuth();
  const [kind, setKind] = useState<Kind>('all');
  const [sportId, setSportId] = useState('all');
  const [mineOnly, setMineOnly] = useState(false);
  // Everything for the sport at once; the tabs and the switch only narrow what's already here, so they're instant.
  const { state, reload } = useLoad(() => eventService.upcoming({ sportId, days: 60, limit: 100 }, user!), `${user?.id}|${sportId}`);

  const all = useMemo(() => (state.status === 'ready' ? state.data.filter((e) => !mineOnly || e.mine) : []), [state, mineOnly]);
  const shown = all.filter((e) => kind === 'all' || e.kind === kind);
  const counts = { all: all.length, tournament: all.filter((e) => e.kind === 'tournament').length, match: all.filter((e) => e.kind === 'match').length };
  const filtered = kind !== 'all' || sportId !== 'all' || mineOnly;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Upcoming events</h1>
        <p className="mt-1 text-sm text-text-muted">Tournaments and matches in the next 60 days, soonest first.</p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs tabs={tabs} value={kind} onChange={setKind} counts={state.status === 'ready' ? counts : undefined} label="Kind of event" />
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-44">
            <Select aria-label="Sport" value={sportId} onChange={(e) => setSportId(e.target.value)}>
              <option value="all">All sports</option>
              {sportsCatalog.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <Switch checked={mineOnly} onChange={setMineOnly} label="Only mine" />
        </div>
      </div>

      {state.status === 'error' ? (
        <ErrorState title="We couldn't load events" onRetry={reload} />
      ) : state.status === 'loading' ? (
        <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading events">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={filtered ? 'Nothing matches' : 'Nothing coming up yet'}
          description={filtered ? 'Try another sport, or show everything.' : 'New tournaments and open matches show here. You could also start a match yourself.'}
          action={
            filtered ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setKind('all');
                  setSportId('all');
                  setMineOnly(false);
                }}
              >
                Show everything
              </Button>
            ) : (
              <Link to="/matches" className="text-sm font-medium text-brand hover:underline">
                Go to Matches
              </Link>
            )
          }
        />
      ) : (
        groups(shown).map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h2 className="mb-3 text-lg text-text">{g.title}</h2>
            <ul className="stagger grid grid-cols-1 gap-3 xl:grid-cols-2">
              {g.events.map((e) => (
                <li key={e.id} className="min-w-0">
                  <EventRow event={e} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
