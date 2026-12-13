import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/hooks/useToast';
import { aiService } from '@/services/aiService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import type { MatchCompletion, MatchDetail, SuggestedPlayersResult } from '@/types';


/** For the organizer: players who fit this match (skill, distance, usual times, reliability), to invite. */
export function SuggestedPlayersPanel({ match, onChanged }: { match: MatchDetail; onChanged: (m: MatchDetail) => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ key: string; result: SuggestedPlayersResult | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<{ id: string; playerName: string } | null>(null);
  const key = `${match.id}:${match.playersCount}:${match.invitations?.length ?? 0}`;

  useEffect(() => {
    let active = true;
    aiService
      .suggestedPlayers(match.id)
      .then((result) => active && setData({ key, result }))
      .catch(() => active && setData({ key, result: null }));
    return () => {
      active = false;
    };
  }, [match.id, key]);

  async function act(id: string, fn: () => Promise<MatchDetail>, title: string) {
    setBusy(id);
    try {
      onChanged(await fn());
      toast({ title, tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  const pending = (match.invitations ?? []).filter((i) => i.status === 'pending');
  const answered = (match.invitations ?? []).filter((i) => i.status !== 'pending');
  const current = data?.key === key ? data : null;
  if (current && !current.result) return null;

  return (
    <Card aria-label="Suggested players">
      <CardHeader title="Suggested players" description="Free then, at your level, nearby and reliable" action={<Sparkles size={16} className="text-brand" aria-hidden="true" />} />
      {!current?.result ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          {current.result.completion && <CompletionBar c={current.result.completion} />}
          {current.result.players.length === 0 ? (
            <p className="text-sm text-text-muted">
              {current.result.completion?.spotsLeft === 0 ? 'This match is full.' : 'No one else fits right now. Players who play this sport and are free at this time appear here.'}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border" aria-label="Players to invite">
              {current.result.players.slice(0, 6).map((p) => (
                <li key={p.userId} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 text-sm text-text">
                      <Link to={`/players/${p.userId}`} className="font-medium hover:text-brand">
                        {p.name}
                      </Link>
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">{p.compatibility ?? Math.round(p.score * 100)}% match</span>
                    </p>
                    <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-muted">
                      <div className="flex gap-1"><dt>Skill</dt><dd className="text-text">{p.skillLevel ?? 'not set'}</dd></div>
                      <div className="flex gap-1"><dt>Distance</dt><dd className="text-text">{p.distanceKm === null ? 'unknown' : p.distanceKm === 0 ? 'under 1 km' : `about ${p.distanceKm} km`}</dd></div>
                      <div className="flex gap-1"><dt>Reliability</dt><dd className="text-text">{p.reliabilityTier === 'New' ? 'new player' : p.reliabilityTier}</dd></div>
                    </dl>
                    {p.reasons.length > 0 && (
                      <ul className="mt-1 text-xs text-text-muted">
                        {p.reasons.map((r) => <li key={r}>✓ {r}</li>)}
                      </ul>
                    )}
                    {p.notes && p.notes.length > 0 && <p className="mt-1 text-xs text-text-faint">{p.notes.join(' · ')}</p>}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<UserPlus size={13} />}
                    disabled={busy !== null || match.spotsLeft === 0 || current.result?.completion?.canInviteMore === false}
                    onClick={() => act(p.userId, () => aiService.invite(match.id, p.userId), `${p.name} invited`)}
                  >
                    Invite
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {(pending.length > 0 || answered.length > 0) && (
            <div className="mt-4 border-t border-border pt-3">
              <p className="mb-2 text-xs font-medium text-text-muted">Invited</p>
              <ul className="flex flex-col gap-2">
                {[...pending, ...answered].map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-text">{i.playerName}</span>
                    <span className="flex items-center gap-2">
                      <Badge tone={i.status === 'accepted' ? 'brand' : i.status === 'declined' ? 'neutral' : 'warning'}>{i.status === 'pending' ? 'Waiting' : i.status === 'accepted' ? 'Joined' : 'Declined'}</Badge>
                      {i.status === 'pending' && (
                        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setWithdrawing({ id: i.id, playerName: i.playerName })}>
                          Withdraw
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 text-xs text-text-faint">
            Ranked by distance ({current.result.weights.location * 100}%), skill ({current.result.weights.skill * 100}%), usual playing times ({current.result.weights.availability * 100}%) and reliability ({current.result.weights.reliability * 100}%).
          </p>
        </>
      )}
      <ConfirmDialog
        open={withdrawing !== null}
        title="Withdraw this invitation?"
        description={withdrawing ? `${withdrawing.playerName} will no longer be able to join through this invitation. You can invite them again later.` : ''}
        confirmLabel="Withdraw invitation"
        cancelLabel="Keep invitation"
        busyLabel="Withdrawing…"
        onClose={() => setWithdrawing(null)}
        onConfirm={() => withdrawing && act(withdrawing.id, () => aiService.withdrawInvitation(withdrawing.id), 'Invitation withdrawn')}
      />
    </Card>
  );
}

/** How close the booking is to a full team. */
function CompletionBar({ c }: { c: MatchCompletion }) {
  const pct = c.maxPlayers ? Math.round((c.players / c.maxPlayers) * 100) : 0;
  return (
    <div className="mb-4 rounded-2xl bg-surface-raised p-3" aria-label="Team completion">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-text">{c.players} of {c.maxPlayers} players</span>
        <span className="text-xs text-text-muted">{c.spotsLeft === 0 ? 'Full' : `${c.spotsLeft} ${c.spotsLeft === 1 ? 'spot' : 'spots'} left`}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-border" role="progressbar" aria-valuemin={0} aria-valuemax={c.maxPlayers} aria-valuenow={c.players} aria-label="Players joined">
        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </div>
      {(c.pendingInvitations > 0 || c.pendingRequests > 0) && (
        <p className="mt-2 text-xs text-text-muted">
          Waiting on {c.pendingInvitations} {c.pendingInvitations === 1 ? 'invitation' : 'invitations'} and {c.pendingRequests} join {c.pendingRequests === 1 ? 'request' : 'requests'}.
        </p>
      )}
      {c.spotsLeft > 0 && !c.canInviteMore && <p className="mt-1 text-xs text-warning">You’ve invited enough people for the spots left. Wait for replies first.</p>}
    </div>
  );
}

/** For the invited player: accept (join) or decline, on the match page. */
export function InvitationAnswer({ match, onChanged }: { match: MatchDetail; onChanged: (m: MatchDetail) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!match.myInvitationId) return null;
  async function answer(status: 'accepted' | 'declined') {
    setBusy(true);
    try {
      onChanged(await aiService.answerInvitation(match.myInvitationId!, status));
      toast({ title: status === 'accepted' ? 'You’re in' : 'Invitation declined', tone: 'success' });
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-text">{match.organizerName} invited you to play.</p>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || match.spotsLeft === 0} onClick={() => answer('accepted')}>
          Accept and join
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => answer('declined')}>
          Decline
        </Button>
      </div>
    </div>
  );
}

/** On the Matches page: invitations waiting for an answer (hidden when there are none). */
export function MyInvitations() {
  const [list, setList] = useState<Awaited<ReturnType<typeof aiService.myInvitations>> | null>(null);
  useEffect(() => {
    let active = true;
    aiService
      .myInvitations()
      .then((l) => active && setList(l))
      .catch(() => active && setList([]));
    return () => {
      active = false;
    };
  }, []);
  if (!list?.length) return null;
  return (
    <Card aria-label="Invitations">
      <CardHeader title="You’re invited" description="Organizers picked you for these matches" />
      <ul className="flex flex-col divide-y divide-border">
        {list.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Link to={`/matches/${i.match.id}`} className="text-sm text-text hover:text-brand">
                {i.match.title}
              </Link>
              <p className="text-xs text-text-muted">
                {i.match.sportName} · {i.match.facilityName} · {formatDateLabel(i.match.date)}, {formatTimeRange(i.match.startTime, i.match.endTime)} · from {i.invitedBy}
              </p>
            </div>
            <Link to={`/matches/${i.match.id}`} className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text hover:border-brand/40 hover:text-brand">
              Answer
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
