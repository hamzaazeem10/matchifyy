import { useState } from 'react';
import { ArrowLeftRight, CheckCircle2, RefreshCw, Save, Scale } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { aiService } from '@/services/aiService';
import type { BalancedPlayer, MatchDetail, SavedTeams, TeamBalance } from '@/types';

const TONE = { 'Very even': 'brand', Even: 'info', Uneven: 'warning' } as const;

/**
 * For the organizer: split the players who are in into two even teams, swap players by hand, see how even it is, and
 * save them (after confirming; each player is then told their team). Manual changes stay until "Generate again" is
 * pressed and confirmed. Nothing is saved without the organizer pressing Save.
 */
export function TeamBalancer({ match, onSaved }: { match: MatchDetail; onSaved?: (t: SavedTeams) => void }) {
  const [balance, setBalance] = useState<TeamBalance | null>(null);
  const [manual, setManual] = useState(false);
  const [picked, setPicked] = useState<{ a?: string; b?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState<'regenerate' | 'save' | null>(null);

  async function run(fn: () => Promise<{ balance: TeamBalance }>, isManual: boolean) {
    setBusy(true);
    setError(null);
    try {
      setBalance((await fn()).balance);
      setManual(isManual);
      setPicked({});
      setSaved(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const regenerate = () => run(() => aiService.teamSuggestion(match.id), false);
  const generate = () => {
    if (manual) setConfirming('regenerate');
    else void regenerate();
  };

  const swap = () => {
    if (!balance || !picked.a || !picked.b) return;
    const ids = (t: BalancedPlayer[]) => t.map((p) => p.userId);
    const a = ids(balance.teams[0].players).map((u) => (u === picked.a ? picked.b! : u));
    const b = ids(balance.teams[1].players).map((u) => (u === picked.b ? picked.a! : u));
    void run(() => aiService.evaluateTeams(match.id, a, b), true);
  };

  const save = async () => {
    if (!balance) return;
    setBusy(true);
    setError(null);
    try {
      const result = await aiService.saveTeams(match.id, balance.teams[0].players.map((p) => p.userId), balance.teams[1].players.map((p) => p.userId));
      setSaved(true);
      onSaved?.(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card aria-label="Team balancing">
      <CardHeader title="Balanced teams" description="Split the players who are in into two even teams" action={<Scale size={16} className="text-brand" aria-hidden="true" />} />
      {!balance ? (
        <Button size="sm" disabled={busy || match.playersCount < 2} onClick={generate}>
          Generate teams
        </Button>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={TONE[balance.verdict]}>{balance.verdict}</Badge>
            <span className="text-text-muted">
              {balance.evenness}% even · strength {balance.teams[0].strength} vs {balance.teams[1].strength} · {manual ? 'arranged by you' : `found by ${balance.method}`}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {balance.teams.map((t, i) => (
              <div key={i} className="rounded-2xl border border-border p-3">
                <p className="mb-2 flex items-baseline justify-between font-display text-sm font-semibold uppercase text-text">
                  Team {i === 0 ? 'A' : 'B'} <span className="font-body text-xs font-normal normal-case text-text-muted">{t.players.length} players · avg {t.average}</span>
                </p>
                <ul role="group" aria-label={`Team ${i === 0 ? 'A' : 'B'}`} className="flex flex-col gap-1">
                  {t.players.map((p) => {
                    const key = i === 0 ? 'a' : 'b';
                    const on = picked[key] === p.userId;
                    return (
                      <li key={p.userId}>
                        <button
                          type="button"
                          aria-pressed={on}
                          title={p.basis}
                          onClick={() => setPicked((x) => ({ ...x, [key]: on ? undefined : p.userId }))}
                          className={['flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm transition-colors', on ? 'bg-selected text-on-selected' : 'hover:bg-surface-raised'].join(' ')}
                        >
                          <span>{p.name}</span>
                          <span className={['text-xs', on ? '' : 'text-text-muted'].join(' ')}>{p.unknown ? 'no level set' : p.skillLevel}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<ArrowLeftRight size={14} />} disabled={busy || !picked.a || !picked.b} onClick={swap}>
              Swap selected
            </Button>
            <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} disabled={busy} onClick={generate}>
              Generate again
            </Button>
            {saved ? (
              <span className="inline-flex h-8 items-center gap-1.5 px-2 text-sm font-medium text-brand">
                <CheckCircle2 size={15} aria-hidden="true" /> Teams saved
              </span>
            ) : (
              <Button size="sm" icon={<Save size={14} />} disabled={busy} onClick={() => setConfirming('save')}>
                Save teams
              </Button>
            )}
          </div>
          <ul className="list-disc pl-4 text-xs text-text-muted">
            {balance.explanation.map((e) => <li key={e}>{e}</li>)}
          </ul>
          <p className="text-xs text-text-faint">Nothing is saved until you press Save teams; saving again replaces the teams.</p>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
      <ConfirmDialog
        open={confirming !== null}
        title={confirming === 'save' ? 'Save these teams?' : 'Generate new teams?'}
        description={confirming === 'save' ? 'Each player will be told which team they’re on. Saving again later replaces these teams.' : 'Your manual swaps will be replaced by a fresh split.'}
        confirmLabel={confirming === 'save' ? 'Save teams' : 'Generate new teams'}
        cancelLabel={confirming === 'save' ? 'Not yet' : 'Keep my swaps'}
        busyLabel={confirming === 'save' ? 'Saving…' : 'Generating…'}
        onClose={() => setConfirming(null)}
        onConfirm={() => (confirming === 'save' ? save() : regenerate())}
      />
    </Card>
  );
}
