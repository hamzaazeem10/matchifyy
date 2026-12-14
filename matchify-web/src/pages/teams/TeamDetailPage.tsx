import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Crown, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { InvitePlayerModal } from '@/components/teams/InvitePlayerModal';
import { CaptainPanel, MembersList } from '@/components/teams/TeamDetailParts';
import { StatsRow, TeamAvatar, TeamRelationBadge } from '@/components/teams/TeamBits';
import { TeamFormModal } from '@/components/teams/TeamFormModal';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { ApiRequestError } from '@/services/api';
import { teamService } from '@/services/teamService';
import type { TeamDetail, TeamInvitationView, TeamMemberView, TeamRequestView } from '@/types';

type State = { id: string; status: 'ready'; team: TeamDetail } | { id: string; status: 'notfound' | 'error' };
type Confirm = { kind: 'leave' } | { kind: 'declineInvite' } | { kind: 'disband' } | { kind: 'withdraw' } | { kind: 'remove'; member: TeamMemberView } | { kind: 'decline'; request: TeamRequestView } | { kind: 'cancelInvite'; invitation: TeamInvitationView };

const back = (
  <Link to="/teams" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} /> All teams
  </Link>
);

export function TeamDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [acting, setActing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [editing, setEditing] = useState(false);
  const [inviting, setInviting] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    teamService
      .getById(id, user)
      .then((team) => active && setState({ id, status: 'ready', team }))
      .catch((err) => active && setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, user, attempt]);

  const current = state?.id === id ? state : null;

  /** Runs an action, reports the outcome, and refreshes from the server's answer (or leaves the page if the team is gone). */
  async function run(action: () => Promise<TeamDetail | { success: true } | { teamId: string }>, success: { title: string; description?: string }, leaves = false) {
    setActing(true);
    try {
      const result = await action();
      if (leaves) navigate('/teams');
      else if ('members' in result) setState({ id, status: 'ready', team: result });
      else setAttempt((a) => a + 1);
      toast({ ...success, tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
      setAttempt((a) => a + 1); // show the truth if something changed under us
    } finally {
      setActing(false);
    }
  }

  if (!current) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading team">
        {back}
        <Skeleton className="h-36" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (current.status !== 'ready') {
    return (
      <div className="flex flex-col gap-6">
        {back}
        {current.status === 'notfound' ? (
          <ErrorState title="Team not found" description="This team may have been disbanded, or the link is incorrect." />
        ) : (
          <ErrorState title="We couldn't load this team" onRetry={() => { setState(null); setAttempt((a) => a + 1); }} />
        )}
      </div>
    );
  }

  const t = current.team;
  const full = t.membersCount >= t.maxMembers;
  const captain = t.relation === 'captain';

  return (
    <div className="flex flex-col gap-6">
      {back}

      <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <TeamAvatar name={t.name} size="lg" />
          <div className="min-w-0">
            <h1 className="page-title">{t.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone="info">{t.sportName}</Badge>
              <TeamRelationBadge relation={t.relation} />
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-text-muted">
              <Crown size={14} /> Captain: <span className="text-text">{t.captainName}</span>
            </p>
          </div>
        </div>
        <div className="mt-5">
          <StatsRow stats={t.stats} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <MembersList members={t.members} maxMembers={t.maxMembers} viewerId={user?.id ?? ''} canRemove={captain} acting={acting} onRemove={(member) => setConfirm({ kind: 'remove', member })} />
          {captain && (
            <CaptainPanel
              requests={t.requests}
              invitations={t.invitations}
              full={full}
              acting={acting}
              onAccept={(r) => user && run(() => teamService.respondToRequest(user, r.id, 'accepted'), { title: `${r.playerName} joined the team`, description: 'They’ve been told.' })}
              onDecline={(r) => setConfirm({ kind: 'decline', request: r })}
              onCancelInvitation={(i) => setConfirm({ kind: 'cancelInvite', invitation: i })}
            />
          )}
        </div>

        <aside aria-label="Team actions">
          <Card>
            <CardHeader title={captain ? 'Captain tools' : 'Join this team'} description={`${t.membersCount} of ${t.maxMembers} members`} />
            <div className="flex flex-col gap-3">
              {t.relation === 'none' &&
                (full ? (
                  <Button fullWidth disabled>
                    Team is full
                  </Button>
                ) : (
                  <Button fullWidth disabled={acting} onClick={() => user && run(() => teamService.requestToJoin(user, t.id), { title: 'Request sent', description: `${t.captainName} will be notified.` })}>
                    Request to join
                  </Button>
                ))}
              {t.relation === 'requested' && (
                <>
                  <p className="text-sm text-text-muted">Your request is waiting for {t.captainName}. You’ll be notified when they answer.</p>
                  <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'withdraw' })}>
                    Withdraw request
                  </Button>
                </>
              )}
              {t.relation === 'invited' && (
                <>
                  <p className="text-sm text-text-muted">{t.captainName} invited you to join.</p>
                  <Button fullWidth disabled={acting} onClick={() => user && t.myInvitationId && run(() => teamService.respondToInvitation(user, t.myInvitationId as string, 'accepted'), { title: `You joined ${t.name}` })}>
                    Accept invitation
                  </Button>
                  <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'declineInvite' })}>
                    Decline
                  </Button>
                </>
              )}
              {t.relation === 'member' && (
                <>
                  <p className="text-sm text-brand">You’re on this team.</p>
                  <Button fullWidth variant="secondary" disabled={acting} onClick={() => setConfirm({ kind: 'leave' })}>
                    Leave team
                  </Button>
                </>
              )}
              {captain && (
                <>
                  <Button fullWidth icon={<UserPlus size={15} />} disabled={acting || full} onClick={() => setInviting(true)}>
                    {full ? 'Team is full' : 'Invite players'}
                  </Button>
                  <Button fullWidth variant="secondary" disabled={acting} onClick={() => setEditing(true)}>
                    Edit team
                  </Button>
                  <Button fullWidth variant="danger" disabled={acting} onClick={() => setConfirm({ kind: 'disband' })}>
                    Disband team
                  </Button>
                </>
              )}
            </div>
          </Card>
        </aside>
      </div>

      {editing && (
        <TeamFormModal
          mode="edit"
          initial={{ name: t.name, sportId: t.sportId }}
          onClose={() => setEditing(false)}
          onSubmit={async (input) => {
            if (!user) return;
            setState({ id, status: 'ready', team: await teamService.update(user, t.id, input) });
            toast({ title: 'Team updated', tone: 'success' });
          }}
        />
      )}
      {inviting && <InvitePlayerModal teamId={t.id} teamName={t.name} onInvited={(team) => setState({ id, status: 'ready', team })} onClose={() => setInviting(false)} />}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.kind === 'leave' ? 'Leave this team?' : confirm?.kind === 'disband' ? 'Disband this team?' : confirm?.kind === 'withdraw' ? 'Withdraw your request?' : confirm?.kind === 'remove' ? `Remove ${confirm.member.name}?` : confirm?.kind === 'cancelInvite' ? 'Cancel this invitation?' : confirm?.kind === 'declineInvite' ? 'Decline this invitation?' : 'Decline this request?'}
        description={
          confirm?.kind === 'leave'
            ? 'You’ll be removed from the team, and the captain will be told. You can ask to join again later.'
            : confirm?.kind === 'disband'
              ? `${t.name} will be deleted for everyone. Members are told, and pending requests and invitations are cancelled. This can’t be undone.`
              : confirm?.kind === 'declineInvite'
                ? `${t.captainName} will be told you won’t join ${t.name}. They’d have to invite you again.`
              : confirm?.kind === 'withdraw'
                ? 'You’ll no longer be waiting to join. You can ask again later.'
                : confirm?.kind === 'remove'
                  ? `${confirm.member.name} will be taken off the team and told about it.`
                  : confirm?.kind === 'cancelInvite'
                    ? `${confirm.invitation.playerName} will no longer be able to join ${t.name} with this invitation. You can invite them again later.`
                  : confirm?.kind === 'decline'
                    ? `${confirm.request.playerName} will be told you declined, and won’t be able to ask again.`
                    : ''
        }
        confirmLabel={confirm?.kind === 'leave' ? 'Leave team' : confirm?.kind === 'disband' ? 'Disband team' : confirm?.kind === 'withdraw' ? 'Withdraw request' : confirm?.kind === 'remove' ? 'Remove player' : confirm?.kind === 'cancelInvite' ? 'Cancel invitation' : confirm?.kind === 'declineInvite' ? 'Decline invitation' : 'Decline request'}
        cancelLabel={confirm?.kind === 'disband' ? 'Keep team' : confirm?.kind === 'leave' ? 'Stay on team' : confirm?.kind === 'cancelInvite' || confirm?.kind === 'declineInvite' ? 'Keep invitation' : 'Go back'}
        busyLabel="Working…"
        danger
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm || !user) return;
          if (confirm.kind === 'leave') return run(() => teamService.leave(user, t.id), { title: `You left ${t.name}` }, true);
          if (confirm.kind === 'disband') return run(() => teamService.disband(user, t.id), { title: 'Team disbanded', description: 'Members have been told.' }, true);
          if (confirm.kind === 'declineInvite' && t.myInvitationId) return run(() => teamService.respondToInvitation(user, t.myInvitationId as string, 'declined'), { title: 'Invitation declined' });
          if (confirm.kind === 'withdraw' && t.myRequestId) return run(() => teamService.withdrawRequest(user, t.myRequestId as string), { title: 'Request withdrawn' });
          if (confirm.kind === 'remove') return run(() => teamService.removeMember(user, t.id, confirm.member.playerId), { title: `${confirm.member.name} removed`, description: 'They’ve been told.' });
          if (confirm.kind === 'decline') return run(() => teamService.respondToRequest(user, confirm.request.id, 'rejected'), { title: 'Request declined', description: `${confirm.request.playerName} has been told.` });
          if (confirm.kind === 'cancelInvite') return run(() => teamService.cancelInvitation(user, confirm.invitation.id), { title: 'Invitation cancelled', description: confirm.invitation.playerName });
        }}
      />
    </div>
  );
}
