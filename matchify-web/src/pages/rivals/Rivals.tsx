import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Shield, Swords } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { Switch } from '@/components/ui/Switch';
import { bookingLink } from '@/utils/ai';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { aiService } from '@/services/aiService';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import { PlayerRivals } from '@/components/ai/PlayerRivals';
import type { Challenge, ChallengeAction, Rival, RivalryLeaderboardRow, RivalsView, SlotSuggestion } from '@/types';

const TIER = { casual: { label: 'Casual rivals', tone: 'neutral' }, regular: { label: 'Regular rivals', tone: 'info' }, top: { label: 'Top rivals', tone: 'warning' } } as const;

const slotText = (s: SlotSuggestion) => `${formatDateLabel(s.date)}, ${formatTimeRange(s.startTime, s.endTime)} · ${s.facilityName}, ${s.courtName} · ${formatPKR(s.price)}`;

const STAGE_TEXT: Record<Challenge['stage'], (c: Challenge) => string> = {
  pending: (c) => (c.direction === 'incoming' ? `${c.rival.name} challenged ${c.myTeam.name} to a rematch. Pick a time or decline.` : `Waiting for ${c.rival.name} to answer.`),
  awaiting_booking: () => 'Accepted. One of the captains needs to book the court; until then someone else could take it.',
  booked: () => 'Accepted and the court is booked. Good luck!',
  awaiting_result: () => 'The game has been played. Record the score.',
  result_pending: (c) => (c.result?.recordedByMe ? `Waiting for ${c.rival.name}’s captain to confirm the score.` : `${c.rival.name}’s captain recorded the score. Confirm it or say it’s wrong.`),
  played: () => 'Played. The result counts in your head-to-head record.',
  declined: () => 'Declined.',
  cancelled: () => 'Cancelled.',
  expired: () => 'Expired: the offered times passed without a booking.',
};

function ChallengeCard({ c, captain, onAct, busy }: { c: Challenge; captain: boolean; onAct: (a: ChallengeAction, done: string) => void; busy: boolean }) {
  const [pick, setPick] = useState(c.proposedSlots.find((s) => s.available !== false)?.slotId ?? '');
  const [mine, setMine] = useState('');
  const [theirs, setTheirs] = useState('');
  const open = ['pending', 'awaiting_booking', 'booked', 'awaiting_result', 'result_pending'].includes(c.stage);
  return (
    <li className="rounded-xl border border-border bg-surface-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-text">
          {c.myTeam.name} <span className="text-text-muted">vs</span> {c.rival.name}
          {c.sport ? <span className="text-text-muted"> · {c.sport.name}</span> : null}
        </p>
        <Badge tone={open ? 'warning' : c.stage === 'played' ? 'brand' : 'neutral'}>{c.direction === 'incoming' ? 'Received' : 'Sent'}</Badge>
      </div>
      <p className="mt-1 text-sm text-text-muted">{STAGE_TEXT[c.stage](c)}</p>
      {c.message && <p className="mt-1 text-xs italic text-text-faint">“{c.message}”</p>}
      {c.chosenSlot && <p className="mt-2 text-xs text-text">{slotText(c.chosenSlot)}</p>}
      {c.result && (
        <p className="mt-1 text-sm text-text">
          Score: {c.myTeam.name} {c.result.myScore} – {c.result.rivalScore} {c.rival.name}
        </p>
      )}

      {captain && c.stage === 'pending' && c.direction === 'incoming' && (
        <fieldset className="mt-3">
          <legend className="mb-1 text-xs text-text-muted">Offered times</legend>
          <div className="flex flex-col gap-1.5">
            {c.proposedSlots.map((s) => (
              <label key={s.slotId} className="flex items-start gap-2 text-sm text-text">
                <input type="radio" name={`slot-${c.id}`} value={s.slotId} checked={pick === s.slotId} disabled={s.available === false} onChange={() => setPick(s.slotId)} className="mt-1 accent-[var(--color-brand)]" />
                <span className={s.available === false ? 'text-text-faint line-through' : ''}>{slotText(s)}</span>
              </label>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" disabled={busy || !pick} onClick={() => onAct({ action: 'accept', slotId: pick }, 'Rematch accepted')}>
              Accept
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAct({ action: 'decline' }, 'Challenge declined')}>
              Decline
            </Button>
          </div>
        </fieldset>
      )}
      {captain && c.stage === 'pending' && c.direction === 'outgoing' && (
        <div className="mt-3">
          <p className="mb-2 text-xs text-text-muted">You offered: {c.proposedSlots.map((s) => `${formatDateLabel(s.date)} ${s.startTime}`).join(', ')}</p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAct({ action: 'cancel' }, 'Challenge cancelled')}>
            Cancel challenge
          </Button>
        </div>
      )}
      {captain && c.stage === 'awaiting_booking' && c.chosenSlot && (
        <div className="mt-3 flex gap-2">
          <Link to={bookingLink(c.chosenSlot)} className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-on-brand hover:opacity-90">
            Book the court
          </Link>
          {c.direction === 'outgoing' && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAct({ action: 'cancel' }, 'Rematch cancelled')}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {captain && c.stage === 'awaiting_result' && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onAct({ action: 'result', myScore: Number(mine), rivalScore: Number(theirs) }, 'Score recorded');
          }}
        >
          <div className="w-28">
            <Input label={c.myTeam.name} type="number" min={0} max={99} required value={mine} onChange={(e) => setMine(e.target.value)} />
          </div>
          <div className="w-28">
            <Input label={c.rival.name} type="number" min={0} max={99} required value={theirs} onChange={(e) => setTheirs(e.target.value)} />
          </div>
          <Button size="sm" type="submit" disabled={busy}>
            Record score
          </Button>
        </form>
      )}
      {captain && c.stage === 'result_pending' && !c.result?.recordedByMe && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => onAct({ action: 'confirm' }, 'Result confirmed')}>
            Confirm score
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAct({ action: 'dispute' }, 'Score sent back')}>
            That’s wrong
          </Button>
        </div>
      )}
    </li>
  );
}

function RivalCard({ r, onChallenge, onBlock, busy }: { r: Rival; onChallenge: (slotIds: string[], message: string) => void; onBlock: () => void; busy: boolean }) {
  const slots = r.suggestion?.slots ?? [];
  const [chosen, setChosen] = useState<string[]>(slots.map((s) => s.slotId));
  const [message, setMessage] = useState('');
  return (
    <li className="rounded-xl border border-border bg-surface-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-text">
            {r.myTeam.name} <span className="text-text-muted">vs</span>{' '}
            <Link to={`/teams/${r.rival.id}`} className="hover:text-brand">
              {r.rival.name}
            </Link>
          </p>
          <p className="text-xs text-text-muted">
            {r.sport.name} · captain {r.rival.captainName} · last played {formatDateLabel(r.lastPlayed)}
            {r.active ? '' : ' (a while ago)'}
          </p>
        </div>
        <Badge tone={TIER[r.tier].tone}>{TIER[r.tier].label}</Badge>
      </div>
      <p className="mt-2 text-sm text-text" aria-label="Head-to-head record">
        {r.record.wins} won · {r.record.losses} lost · {r.record.draws} drawn
        <span className="text-text-muted"> ({r.record.played} played, {r.record.close} close)</span>
      </p>
      {r.openChallengeId && <p className="mt-1 text-xs text-warning">A rematch is already arranged: see Challenges.</p>}
      {r.myTeam.isCaptain && r.suggestion && slots.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="text-xs text-text-muted">
            Suggested rematch at {r.suggestion.facilityName} ({r.suggestion.area}), between both captains and at times you both usually play. Offer up to three:
          </p>
          <div className="mt-2 flex flex-col gap-1.5">
            {slots.map((s) => (
              <label key={s.slotId} className="flex items-start gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  checked={chosen.includes(s.slotId)}
                  onChange={(e) => setChosen((c) => (e.target.checked ? [...c, s.slotId].slice(0, 3) : c.filter((x) => x !== s.slotId)))}
                  className="mt-1 accent-[var(--color-brand)]"
                />
                <span>
                  {slotText(s)}
                  {s.reasons.length ? <span className="text-xs text-text-faint"> · {s.reasons.join(' · ')}</span> : null}
                </span>
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1">
              <Input label="Message (optional)" maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Rematch? Same time as last time." />
            </div>
            <Button size="sm" icon={<Swords size={13} />} disabled={busy || chosen.length === 0} onClick={() => onChallenge(chosen, message)}>
              Send challenge
            </Button>
          </div>
        </div>
      )}
      {r.myTeam.isCaptain && r.active && !r.openChallengeId && r.suggestion === null && (
        <p className="mt-2 text-xs text-text-faint">No open slots suit both teams in the next two weeks. Check back soon.</p>
      )}
      {r.myTeam.isCaptain && (
        <div className="mt-3">
          <Button size="sm" variant="ghost" disabled={busy} onClick={onBlock} aria-label={`Block ${r.rival.name}`}>
            Block this team
          </Button>
        </div>
      )}
    </li>
  );
}

export function Rivals() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [blocking, setBlocking] = useState<Rival | null>(null);
  const { state, reload } = useLoad<{ view: RivalsView; board: RivalryLeaderboardRow[] }>(async () => {
    const [view, board] = await Promise.all([aiService.rivals(), aiService.rivalsLeaderboard().catch(() => [])]);
    return { view, board };
  }, 'rivals');

  async function act(fn: () => Promise<unknown>, title: string) {
    setBusy(true);
    try {
      await fn();
      toast({ title, tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Rivals</h1>
        <p className="mt-1 text-sm text-text-muted">Teams you keep meeting, your head-to-head record, and rematches at times that suit both sides.</p>
      </div>

      {state.status === 'loading' ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState title="We couldn’t load your rivals" onRetry={reload} />
      ) : (
        <>
          <Card aria-label="Rivals setting">
            <CardHeader title="Taking part" />
            <Switch
              checked={state.data.view.optedIn}
              label="Take part in rivals"
              description="Your teams appear as rivals and can be challenged to rematches. Turn it off to stay out of it."
              disabled={busy}
              onChange={(v) => act(() => aiService.setRivalOptIn(v), v ? 'Rivals turned on' : 'Rivals turned off')}
            />
          </Card>

          {state.data.view.teams.length === 0 ? (
            <EmptyState
              icon={Shield}
              title="No team yet"
              description="Rivals are teams you’ve played in tournaments or rematches. Join or create a team to get started."
              action={
                <Link to="/teams" className="text-sm text-brand hover:underline">
                  Go to Teams
                </Link>
              }
            />
          ) : (
            <>
              {state.data.view.challenges.length > 0 && (
                <Card aria-label="Challenges">
                  <CardHeader title="Challenges" description="Rematches you’ve sent and received" />
                  <ul className="flex flex-col gap-3">
                    {state.data.view.challenges.map((c) => (
                      <ChallengeCard
                        key={c.id}
                        c={c}
                        busy={busy}
                        captain={state.data.view.teams.find((t) => t.id === c.myTeam.id)?.isCaptain ?? false}
                        onAct={(a, done) => act(() => aiService.actOnChallenge(c.id, a), done)}
                      />
                    ))}
                  </ul>
                </Card>
              )}

              <Card aria-label="Your rivals">
                <CardHeader title="Your rivals" description="Two games against each other, or one close one (decided by 2 or less), makes a rivalry" />
                {state.data.view.rivals.length === 0 ? (
                  <p className="text-sm text-text-muted">No rivals yet. Play other teams in tournaments, and teams you meet more than once (or in a close game) appear here.</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {state.data.view.rivals.map((r) => (
                      <RivalCard key={`${r.myTeam.id}-${r.rival.id}`} r={r} busy={busy} onBlock={() => setBlocking(r)} onChallenge={(slotIds, message) => act(() => aiService.challenge(r.myTeam.id, r.rival.id, slotIds, message || undefined), `Challenge sent to ${r.rival.name}`)} />
                    ))}
                  </ul>
                )}
              </Card>

              {!!state.data.view.blocked?.length && (
                <Card aria-label="Blocked teams">
                  <CardHeader title="Blocked teams" description="They can’t challenge your team, and you don’t appear as rivals" />
                  <ul className="flex flex-col divide-y divide-border">
                    {state.data.view.blocked.map((b) => {
                      const team = state.data.view.teams.find((t) => t.id === b.teamId);
                      return (
                        <li key={`${b.teamId}-${b.rival.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                          <span className="text-text">
                            {b.rival.name} <span className="text-text-muted">· blocked by {team?.name}</span>
                          </span>
                          {team?.isCaptain && (
                            <Button size="sm" variant="secondary" disabled={busy} aria-label={`Unblock ${b.rival.name}`} onClick={() => act(() => aiService.unblockRival(b.teamId, b.rival.id), `${b.rival.name} unblocked`)}>
                              Unblock
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              )}
            </>
          )}

          <Card aria-label="Rivalry leaderboard">
            <CardHeader title="Biggest rivalries" description="The most played active rivalries on Matchify" />
            {state.data.board.length === 0 ? (
              <p className="text-sm text-text-muted">No active rivalries yet.</p>
            ) : (
              <ol className="flex flex-col divide-y divide-border">
                {state.data.board.map((b) => (
                  <li key={`${b.teamA.id}-${b.teamB.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="text-text">
                      <span className="mr-2 text-text-faint">{b.rank}.</span>
                      {b.teamA.name} <span className="text-text-muted">vs</span> {b.teamB.name}
                    </span>
                    <span className="text-xs text-text-muted">
                      {b.sport} · {b.record.winsA}–{b.record.winsB}
                      {b.record.draws ? ` (${b.record.draws} drawn)` : ''} · {b.played} games
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </>
      )}

      {state.status === 'ready' && <PlayerRivals />}

      <ConfirmDialog
        open={!!blocking}
        title={`Block ${blocking?.rival.name ?? 'this team'}?`}
        description={`They won’t be able to challenge ${blocking?.myTeam.name ?? 'your team'}, and challenges waiting for an answer are closed. You can unblock them here at any time.`}
        confirmLabel="Block"
        danger
        onClose={() => setBlocking(null)}
        onConfirm={() => {
          if (!blocking) return;
          const { myTeam, rival } = blocking;
          setBlocking(null);
          void act(() => aiService.blockRival(myTeam.id, rival.id), `${rival.name} blocked`);
        }}
      />
    </div>
  );
}
