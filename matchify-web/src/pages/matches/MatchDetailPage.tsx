import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Clock, MapPin } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { AttendancePanel, JoinRequestsPanel, PlayersList } from '@/components/matches/MatchDetailParts';
import { InvitationAnswer, SuggestedPlayersPanel } from '@/components/ai/MatchInvites';
import { TeamBalancer } from '@/components/ai/TeamBalancer';
import { SavedTeamsCard } from '@/components/ai/SavedTeams';
import { PlayersProgress, SkillBadge } from '@/components/matches/MatchBits';
import { matchStatusText } from '@/utils/matchStatus';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { matchService } from '@/services/matchService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import type { MatchDetail, MatchRequestView } from '@/types';
import { FacilityMap } from '@/components/map/LazyMaps';

type State = { id: string; status: 'ready'; match: MatchDetail } | { id: string; status: 'notfound' | 'error' };
type Confirm = { kind: 'leave' } | { kind: 'cancel' } | { kind: 'withdraw' } | { kind: 'decline'; request: MatchRequestView };

const back = (
  <Link to="/matches" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> All matches
  </Link>
);

export function MatchDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [teamsVersion, setTeamsVersion] = useState(0);
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [acting, setActing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    matchService
      .getById(id, user)
      .then((match) => active && setState({ id, status: 'ready', match }))
      .catch((err) => active && setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, user, attempt]);

  const current = state?.id === id ? state : null;

  /** Runs an action, shows the outcome, and refreshes the match from the server's answer. */
  async function run(action: () => Promise<MatchDetail | { success: true }>, success: { title: string; description?: string }) {
    setActing(true);
    try {
      const result = await action();
      if ('players' in result) setState({ id, status: 'ready', match: result });
      else setAttempt((a) => a + 1);
      toast({ ...success, tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
      setAttempt((a) => a + 1); // the match may have changed under us (e.g. it just filled up), so show the truth
    } finally {
      setActing(false);
    }
  }

  if (!current) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading match">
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
          <ErrorState title="Match not found" description="This match may have been removed, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this match" onRetry={() => { setState(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const m = current.match;
  const status = matchStatusText(m);
  const live = m.lifecycle === 'scheduled';

  return (
    <div className="flex flex-col gap-6">
      {back}

      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{m.sportName}</Badge>
          <SkillBadge level={m.skillLevel} />
          <Badge tone={m.lifecycle === 'cancelled' ? 'danger' : m.lifecycle === 'completed' ? 'neutral' : m.spotsLeft === 0 ? 'neutral' : 'warning'} dot>
            {status.text}
          </Badge>
        </div>
        <h1 className="page-title mt-3">{m.title}</h1>
        <ul className="mt-3 flex flex-col gap-1.5 text-sm text-text-muted">
          <li className="flex items-center gap-2">
            <CalendarDays size={14} /> {formatDateLabel(m.date)}
          </li>
          <li className="flex items-center gap-2">
            <Clock size={14} /> {formatTimeRange(m.startTime, m.endTime)}
          </li>
          <li className="flex items-center gap-2">
            <MapPin size={14} />
            <Link to={`/discover/${m.facilityId}`} className="hover:text-brand">
              {m.facilityName}
            </Link>
            · {m.courtName} · {m.area}, {m.region}
          </li>
        </ul>
        {m.location && (
          <div className="mt-4">
            <FacilityMap point={m.location} name={m.facilityName} />
          </div>
        )}
        <p className="mt-3 text-sm text-text-muted">
          Organised by <span className="text-text">{m.organizerName}</span>
        </p>
      </section>

      {m.statusNote && (
        <p role="status" className={['rounded-xl border px-4 py-3 text-sm', m.lifecycle === 'cancelled' ? 'border-danger/30 bg-danger-soft text-danger' : 'border-border bg-surface text-text-muted'].join(' ')}>
          {m.statusNote}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {m.description && (
            <section aria-label="About this game">
              <h2 className="mb-2 text-lg text-text">About this game</h2>
              <p className="text-sm leading-relaxed text-text-muted">{m.description}</p>
            </section>
          )}
          {m.canMarkAttendance ? (
            <AttendancePanel
              players={m.players}
              acting={acting}
              onMark={(playerId, attended) => run(() => matchService.setAttendance(user!, m.id, playerId, attended), { title: 'Attendance saved' })}
              onMarkAllPresent={() => run(() => matchService.markAllPresent(user!, m.id), { title: 'Everyone marked present' })}
            />
          ) : (
            <PlayersList players={m.players} viewerId={user?.id ?? ''} maxPlayers={m.maxPlayers} showAttendance={m.lifecycle === 'completed'} />
          )}
          {m.relation === 'organizer' && (
            <JoinRequestsPanel
              requests={m.requests}
              full={m.spotsLeft === 0 || !live}
              acting={acting}
              onAccept={(r) => run(() => matchService.respond(user!, r.id, 'accepted'), { title: `${r.playerName} is in`, description: 'They’ve been told.' })}
              onReject={(r) => setConfirm({ kind: 'decline', request: r })}
            />
          )}
          {m.relation === 'organizer' && live && (m.spotsLeft > 0 || (m.invitations?.length ?? 0) > 0) && (
            <SuggestedPlayersPanel match={m} onChanged={(match) => setState({ id, status: 'ready', match })} />
          )}
          {(m.relation === 'organizer' || m.relation === 'player') && live && <SavedTeamsCard matchId={m.id} refreshKey={`${m.playersCount}:${teamsVersion}`} />}
          {m.relation === 'organizer' && live && m.lifecycle === 'scheduled' && m.playersCount >= 2 && <TeamBalancer match={m} onSaved={() => setTeamsVersion((v) => v + 1)} />}
        </div>

        <aside aria-label="Match actions" className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Players" description={status.text} />
            <PlayersProgress count={m.playersCount} max={m.maxPlayers} />

            {live && (
              <div className="mt-5 flex flex-col gap-3">
                {m.relation === 'none' && m.myInvitationId && <InvitationAnswer match={m} onChanged={(match) => setState({ id, status: 'ready', match })} />}
                {m.relation === 'none' &&
                  !m.myInvitationId &&
                  (m.spotsLeft > 0 ? (
                    <Button fullWidth disabled={acting} onClick={() => run(() => matchService.requestToJoin(user!, m.id), { title: 'Request sent', description: `${m.organizerName} will be notified.` })}>
                      Request to join
                    </Button>
                  ) : (
                    <Button fullWidth disabled>
                      Match is full
                    </Button>
                  ))}
                {m.relation === 'requested' && (
                  <>
                    <p className="text-sm text-text-muted">
                      Your request is waiting for {m.organizerName}. You’ll be notified when they answer.
                    </p>
                    <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'withdraw' })}>
                      Withdraw request
                    </Button>
                  </>
                )}
                {m.relation === 'player' && (
                  <>
                    <p className="text-sm text-brand">You’re in this match.</p>
                    <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'leave' })}>
                      Leave match
                    </Button>
                  </>
                )}
                {m.relation === 'organizer' && (
                  <>
                    <p className="text-sm text-brand">You’re organising this match.</p>
                    <Link to="/my-bookings" className="text-sm text-text-muted hover:text-text">
                      View the court booking ({m.bookingReference})
                    </Link>
                    <Button fullWidth variant="danger" disabled={acting} onClick={() => setConfirm({ kind: 'cancel' })}>
                      Cancel match
                    </Button>
                  </>
                )}
              </div>
            )}
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={!!confirm}
        title={
          confirm?.kind === 'leave' ? 'Leave this match?' : confirm?.kind === 'cancel' ? 'Cancel this match?' : confirm?.kind === 'withdraw' ? 'Withdraw your request?' : 'Decline this request?'
        }
        description={
          confirm?.kind === 'leave'
            ? 'Your spot will open up for someone else, and the organiser will be told.'
            : confirm?.kind === 'cancel'
              ? 'Everyone in the match will be told it’s off. Your court booking stays, so you still hold the court.'
              : confirm?.kind === 'withdraw'
                ? 'You’ll no longer be waiting to join. You can ask again later.'
                : confirm?.kind === 'decline'
                  ? `${confirm.request.playerName} will be told you declined, and won’t be able to ask again for this match.`
                  : ''
        }
        confirmLabel={confirm?.kind === 'leave' ? 'Leave match' : confirm?.kind === 'cancel' ? 'Cancel match' : confirm?.kind === 'withdraw' ? 'Withdraw request' : 'Decline request'}
        cancelLabel={confirm?.kind === 'cancel' ? 'Keep match' : confirm?.kind === 'leave' ? 'Stay in' : 'Go back'}
        danger
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm || !user) return;
          if (confirm.kind === 'leave') return run(() => matchService.leave(user, m.id), { title: 'You left the match' });
          if (confirm.kind === 'cancel') return run(() => matchService.cancelMatch(user, m.id), { title: 'Match cancelled', description: 'Players have been told.' });
          if (confirm.kind === 'withdraw' && m.myRequestId) return run(() => matchService.withdrawRequest(user, m.myRequestId as string), { title: 'Request withdrawn' });
          if (confirm.kind === 'decline') return run(() => matchService.respond(user, confirm.request.id, 'rejected'), { title: 'Request declined', description: `${confirm.request.playerName} has been told.` });
        }}
      />
    </div>
  );
}
