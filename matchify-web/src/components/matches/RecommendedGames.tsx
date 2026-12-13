// "Recommended for you" on Find a match: open games that fit the player, each with spots left, level, distance,
// the organizer's reliability tier, a "Why recommended" breakdown and one-tap Request to join (with cancel).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { matchService } from '@/services/matchService';
import { recommendedMatchesService, type RecommendedResult } from '@/services/recommendedMatchesService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';

const RADII = [5, 10, 25];
const pct = (n: number) => `${Math.round(n * 100)}%`;
type Join = { status: 'pending'; requestId?: string } | { status: 'busy' };
type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: RecommendedResult | null };

export function RecommendedGames() {
  const { user } = useAuth();
  const toast = useToast();
  const [radius, setRadius] = useState(10);
  const [state, setState] = useState<State>({ status: 'loading' });
  const [joins, setJoins] = useState<Record<string, Join>>({});
  const [attempt, setAttempt] = useState(0);
  const [withdrawing, setWithdrawing] = useState<{ matchId: string; requestId?: string; title: string } | null>(null);

  useEffect(() => {
    let active = true;
    recommendedMatchesService
      .list({ radiusKm: radius })
      .then((data) => active && setState({ status: 'ready', data }))
      .catch(() => active && setState({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [radius, attempt]);

  if (!user || (state.status === 'ready' && !state.data)) return null; // demo build
  const setJoin = (id: string, j: Join | null) =>
    setJoins((prev) => {
      const next = { ...prev };
      if (j) next[id] = j;
      else delete next[id];
      return next;
    });

  async function join(matchId: string) {
    if (!user) return;
    setJoin(matchId, { status: 'busy' });
    try {
      const detail = await matchService.requestToJoin(user, matchId);
      setJoin(matchId, { status: 'pending', requestId: detail.myRequestId });
      toast({ title: 'Request sent', description: 'The organizer will accept or decline it.', tone: 'success' });
    } catch (err) {
      setJoin(matchId, null);
      toast({ title: 'Couldn’t send the request', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }
  async function cancel(matchId: string, requestId?: string) {
    if (!user || !requestId) return;
    setJoin(matchId, { status: 'busy' });
    try {
      await matchService.withdrawRequest(user, requestId);
      setJoin(matchId, null);
      toast({ title: 'Request withdrawn', tone: 'success' });
    } catch (err) {
      setJoin(matchId, { status: 'pending', requestId });
      toast({ title: 'Couldn’t withdraw the request', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <section aria-label="Recommended for you" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-text">Recommended for you</h2>
        <div className="flex gap-1" role="group" aria-label="Distance">
          {RADII.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={radius === r}
              onClick={() => setRadius(r)}
              className={['rounded-full border px-3 py-1 text-xs', radius === r ? 'border-selected bg-selected text-on-selected' : 'border-border text-text-muted hover:bg-surface-hover hover:text-text', 'transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand'].join(' ')}
            >
              {r} km
            </button>
          ))}
        </div>
      </div>

      {state.status === 'loading' ? (
        <div aria-busy="true" className="h-24 animate-pulse rounded-xl bg-surface-raised" />
      ) : state.status === 'error' ? (
        <p className="text-sm text-text-muted">
          Recommendations couldn’t be loaded.{' '}
          <button type="button" className="underline" onClick={() => { setState({ status: 'loading' }); setAttempt((a) => a + 1); }}>
            Try again
          </button>
        </p>
      ) : state.data!.suspendedUntil ? (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          Suggestions are paused while your bookings are paused (until {new Date(state.data!.suspendedUntil).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'long' })}).
        </p>
      ) : state.data!.data.length === 0 ? (
        <p className="rounded-xl border border-border px-4 py-3 text-sm text-text-muted">
          No open games nearby. Widen the radius or <Link to="/my-bookings" className="underline">create one from a booking</Link>.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {state.data!.data.map((s) => {
            const j = joins[s.match.id];
            return (
              <li key={s.match.id} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
                <Link to={`/matches/${s.match.id}`} className="font-medium text-text hover:underline">
                  {s.match.title}
                </Link>
                <p className="text-xs text-text-muted">
                  {s.match.sportName} · {formatDateLabel(s.match.date)} · {formatTimeRange(s.match.startTime, s.match.endTime)}
                </p>
                <p className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full bg-brand-soft px-2 py-0.5 text-brand">{s.spotsLeft} {s.spotsLeft === 1 ? 'spot' : 'spots'} left</span>
                  <span className="rounded-full bg-surface-raised px-2 py-0.5">{s.match.skillLevel ?? 'Any level'}</span>
                  {s.distanceKm !== null && <span className="rounded-full bg-surface-raised px-2 py-0.5">{s.distanceKm === 0 ? '< 1 km' : `${s.distanceKm} km`}</span>}
                  <span className="rounded-full bg-surface-raised px-2 py-0.5">Organizer: {s.organizer.reliabilityTier}</span>
                </p>
                <details className="text-xs text-text-muted">
                  <summary className="cursor-pointer">Why recommended ({s.compatibility}% fit)</summary>
                  <ul className="mt-1 list-disc pl-4">
                    {s.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                    {s.notes.map((n) => (
                      <li key={n} className="text-text-faint">{n}</li>
                    ))}
                  </ul>
                  <p className="mt-1">
                    Skill {pct(s.breakdown.skill)} · usual times {pct(s.breakdown.availability)} · distance {pct(s.breakdown.location)} · organizer reliability {pct(s.breakdown.reliability)}
                  </p>
                </details>
                {j?.status === 'pending' ? (
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning">Request pending</span>
                    <Button size="sm" variant="secondary" onClick={() => setWithdrawing({ matchId: s.match.id, requestId: j.requestId, title: s.match.title })}>
                      Cancel request
                    </Button>
                  </div>
                ) : (
                  <Button size="sm" disabled={j?.status === 'busy'} onClick={() => join(s.match.id)}>
                    {j?.status === 'busy' ? 'Sending…' : 'Request to join'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={withdrawing !== null}
        title="Withdraw your join request?"
        description={withdrawing ? `The organizer of “${withdrawing.title}” will no longer see your request. You can ask to join again while spots are open.` : ''}
        confirmLabel="Withdraw request"
        cancelLabel="Keep request"
        busyLabel="Withdrawing…"
        onClose={() => setWithdrawing(null)}
        onConfirm={() => withdrawing && cancel(withdrawing.matchId, withdrawing.requestId)}
      />
    </section>
  );
}
