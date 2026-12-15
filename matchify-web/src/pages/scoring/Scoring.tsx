import { useState } from 'react';
import { CalendarDays, Check, ClipboardList, MapPin, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Scoreboard, ScoreForm } from '@/components/scoring/Scoring';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { scoringService } from '@/services/scoringService';
import type { ScoringItem } from '@/services/scoringService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';

/** Games the player was asked to keep score of: accept or decline, then record the result once the game starts. */
export function Scoring() {
  const { user } = useAuth();
  const toast = useToast();
  const { state, reload } = useLoad(() => scoringService.mine(user!), `scoring-${user?.id}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  async function run(id: string, action: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await action();
      toast({ title: done, tone: 'success' });
      setEditing(null);
      reload();
    } catch (err) {
      toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  function body(i: ScoringItem) {
    const card = i.scorecard;
    if (card.scorerStatus === 'requested') {
      return (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Check size={14} />} disabled={busy === i.bookingId} onClick={() => run(i.bookingId, () => scoringService.answer(user!, i.bookingId, true), 'You’ll keep the score')}>
            Accept
          </Button>
          <Button size="sm" variant="secondary" icon={<X size={14} />} disabled={busy === i.bookingId} onClick={() => run(i.bookingId, () => scoringService.answer(user!, i.bookingId, false), 'Declined')}>
            Decline
          </Button>
        </div>
      );
    }
    if (card.result && editing !== i.bookingId) {
      return (
        <div className="flex flex-col gap-2">
          <Scoreboard result={card.result} />
          <Button size="sm" variant="secondary" onClick={() => setEditing(i.bookingId)}>
            Correct the score
          </Button>
        </div>
      );
    }
    if (!i.confirmed) return <p className="text-sm text-text-muted">The venue hasn’t confirmed this booking yet.</p>;
    if (!i.started) return <p className="text-sm text-text-muted">You can record the score once the game starts.</p>;
    return <ScoreForm initial={card.result} busy={busy === i.bookingId} onSubmit={(input) => run(i.bookingId, () => scoringService.record(user!, i.bookingId, input), 'Score recorded')} />;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Scoring</h1>
        <p className="mt-1 text-sm text-text-muted">Games you’ve been asked to keep the score of. The players see the score as soon as you record it.</p>
      </div>

      {state.status === 'loading' ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading scoring requests">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState title="We couldn’t load your scoring requests" onRetry={reload} />
      ) : state.data.length === 0 ? (
        <EmptyState icon={ClipboardList} title="Nothing to score" description="When a player asks you to keep the score of their game, it shows up here." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {state.data.map((i) => (
            <Card key={i.bookingId} className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-brand">{i.sportName}</p>
                  <h2 className="mt-1 truncate text-base font-semibold text-text">{i.courtName}</h2>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-text-faint">
                    <MapPin size={12} aria-hidden="true" /> {i.facilityName}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-text-faint">
                    <CalendarDays size={12} aria-hidden="true" /> {formatDateLabel(i.date)} · {formatTimeRange(i.startTime, i.endTime)}
                  </p>
                </div>
                <Badge tone={i.scorecard.result ? 'brand' : i.scorecard.scorerStatus === 'requested' ? 'warning' : 'info'}>
                  {i.scorecard.result ? 'Recorded' : i.scorecard.scorerStatus === 'requested' ? 'New request' : 'To score'}
                </Badge>
              </div>
              <p className="text-sm text-text-muted">Booked by {i.bookedBy} · {i.reference}</p>
              {body(i)}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
