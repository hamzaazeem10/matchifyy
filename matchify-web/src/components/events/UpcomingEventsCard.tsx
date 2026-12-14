import { Link } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { EventRow } from '@/components/events/EventRow';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { eventService } from '@/services/eventService';
import type { UpcomingEvent } from '@/types';

const SHOWN = 4;

/** Their next two events, a tournament they could enter, then more of their own and the soonest open matches. */
function highlights(all: UpcomingEvent[]): UpcomingEvent[] {
  const mine = all.filter((e) => e.mine);
  const open = all.filter((e) => !e.mine && e.state === 'open');
  const [tournament, ...otherTournaments] = open.filter((e) => e.kind === 'tournament');
  return [...mine.slice(0, 2), ...(tournament ? [tournament] : []), ...mine.slice(2), ...otherTournaments, ...open.filter((e) => e.kind === 'match')].slice(0, SHOWN);
}

/** The player dashboard's look at what's on. */
export function UpcomingEventsCard() {
  const { user } = useAuth();
  const { state, reload } = useLoad(() => eventService.upcoming({ days: 21 }, user!), user?.id ?? '');
  const events = state.status === 'ready' ? highlights(state.data) : [];

  return (
    <Card>
      <CardHeader
        title="Upcoming events"
        description="Tournaments and matches in the next three weeks"
        action={
          <Link to="/events" aria-label="See all upcoming events" className="shrink-0 text-sm font-medium text-brand hover:underline">
            See all
          </Link>
        }
      />
      {state.status === 'loading' ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" role="status" aria-busy="true" aria-label="Loading events">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : state.status === 'error' ? (
        <p className="text-sm text-text-muted">
          We couldn’t load events.{' '}
          <button type="button" onClick={reload} className="font-medium text-brand hover:underline">
            Try again
          </button>
        </p>
      ) : events.length === 0 ? (
        <p className="flex items-center gap-2 py-4 text-sm text-text-muted">
          <CalendarDays size={16} aria-hidden="true" /> Nothing coming up yet. New tournaments and matches show here.
        </p>
      ) : (
        <ul className="stagger grid grid-cols-1 gap-3 lg:grid-cols-2">
          {events.map((e) => (
            <li key={e.id} className="min-w-0">
              <EventRow event={e} compact />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
