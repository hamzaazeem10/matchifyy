import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ClipboardList, Search, UserRound, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useToast } from '@/hooks/useToast';
import { profileService } from '@/services/profileService';
import { scoreProblems, scoringService } from '@/services/scoringService';
import type { Scorecard, ScoreInput, ScoreResult } from '@/services/scoringService';
import type { DirectoryPlayer } from '@/types';

/** The final score, big and clear. */
export function Scoreboard({ result }: { result: ScoreResult }) {
  const aWins = result.scoreA > result.scoreB;
  const bWins = result.scoreB > result.scoreA;
  return (
    <div className="rounded-2xl border border-border bg-surface-raised p-4" aria-label={`Final score: ${result.teamA} ${result.scoreA}, ${result.teamB} ${result.scoreB}`}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
        <p className={['truncate text-sm', aWins ? 'font-semibold text-text' : 'text-text-muted'].join(' ')}>{result.teamA}</p>
        <p className="font-display text-3xl font-bold tabular-nums text-text">
          {result.scoreA} <span className="text-text-faint">–</span> {result.scoreB}
        </p>
        <p className={['truncate text-sm', bWins ? 'font-semibold text-text' : 'text-text-muted'].join(' ')}>{result.teamB}</p>
      </div>
      <p className="mt-2 text-center text-xs text-text-faint">{aWins || bWins ? `${aWins ? result.teamA : result.teamB} won` : 'A draw'} · scored by {result.recordedBy}</p>
      {result.notes && <p className="mt-2 text-center text-sm text-text-muted">{result.notes}</p>}
    </div>
  );
}

/** Teams and score; used by the scorer and by the venue. */
export function ScoreForm({ initial, busy, onSubmit }: { initial?: ScoreResult | null; busy: boolean; onSubmit: (input: ScoreInput) => void }) {
  const [teamA, setTeamA] = useState(initial?.teamA ?? 'Team A');
  const [teamB, setTeamB] = useState(initial?.teamB ?? 'Team B');
  const [scoreA, setScoreA] = useState(String(initial?.scoreA ?? 0));
  const [scoreB, setScoreB] = useState(String(initial?.scoreB ?? 0));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState<Partial<Record<keyof ScoreInput, string>>>({});

  function submit(e: FormEvent) {
    e.preventDefault();
    const input: ScoreInput = { teamA, teamB, scoreA: scoreA.trim() === '' ? NaN : Number(scoreA), scoreB: scoreB.trim() === '' ? NaN : Number(scoreB), notes };
    const found = scoreProblems(input);
    setErrors(found);
    if (!Object.keys(found).length) onSubmit(input);
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_5.5rem] gap-2">
        <Input label="First side" value={teamA} onChange={(e) => setTeamA(e.target.value)} error={errors.teamA} />
        <Input label="Score" inputMode="numeric" value={scoreA} onChange={(e) => setScoreA(e.target.value.replace(/[^\d]/g, ''))} error={errors.scoreA} aria-label={`Score for ${teamA || 'the first side'}`} />
        <Input label="Second side" value={teamB} onChange={(e) => setTeamB(e.target.value)} error={errors.teamB} />
        <Input label="Score" inputMode="numeric" value={scoreB} onChange={(e) => setScoreB(e.target.value.replace(/[^\d]/g, ''))} error={errors.scoreB} aria-label={`Score for ${teamB || 'the second side'}`} />
      </div>
      <Textarea label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} error={errors.notes} placeholder="Player of the match, overs, anything worth keeping" />
      <Button type="submit" disabled={busy} icon={<ClipboardList size={15} />}>
        {busy ? 'Saving…' : initial ? 'Save correction' : 'Record score'}
      </Button>
    </form>
  );
}

const STATUS: Record<NonNullable<Scorecard['scorerStatus']>, { label: string; tone: 'warning' | 'brand' | 'danger' }> = {
  requested: { label: 'Waiting for them to accept', tone: 'warning' },
  accepted: { label: 'Will keep the score', tone: 'brand' },
  declined: { label: 'Declined', tone: 'danger' },
};

/**
 * A booking's scorer and score. The player who booked picks (or changes) the scorer while the booking is live; the
 * venue records or corrects the score. Everyone sees the final score once recorded.
 */
export function ScorecardPanel({ bookingId, mode, canChooseScorer, onChanged }: { bookingId: string; mode: 'booker' | 'venue'; canChooseScorer: boolean; onChanged?: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [card, setCard] = useState<Scorecard | null>(null);
  const [failed, setFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 300);
  const [people, setPeople] = useState<DirectoryPlayer[]>([]);

  useEffect(() => {
    let active = true;
    scoringService
      .get(bookingId)
      .then((c) => active && setCard(c))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [bookingId]);

  useEffect(() => {
    if (!picking || !user || debounced.trim().length < 2) return;
    let active = true;
    profileService
      .listPlayers({ search: debounced.trim(), pageSize: 6 }, user)
      .then((r) => active && setPeople(r.data.filter((p) => p.id !== user.id)))
      .catch(() => active && setPeople([]));
    return () => {
      active = false;
    };
  }, [picking, debounced, user]);

  async function run(action: () => Promise<Scorecard>, done: string) {
    setBusy(true);
    try {
      setCard(await action());
      toast({ title: done, tone: 'success' });
      setPicking(false);
      setEditing(false);
      setQuery('');
      onChanged?.();
    } catch (err) {
      toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  if (failed) return <p className="text-sm text-text-muted">The scorecard couldn’t be loaded.</p>;
  if (!card || !user) return <p className="text-sm text-text-faint">Loading scorecard…</p>;

  return (
    <div className="flex flex-col gap-3">
      {card.result && !editing && <Scoreboard result={card.result} />}

      {card.scorer ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <UserRound size={15} className="text-text-faint" aria-hidden="true" />
          <span className="text-text">Scorer: {card.scorer.name}</span>
          {card.scorerStatus && <Badge tone={STATUS[card.scorerStatus].tone}>{STATUS[card.scorerStatus].label}</Badge>}
          {mode === 'booker' && canChooseScorer && !card.result && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setPicking(true)} disabled={busy}>
                Change
              </Button>
              <Button variant="secondary" size="sm" onClick={() => run(() => scoringService.withdraw(user, bookingId), 'Scorer removed')} disabled={busy}>
                Remove
              </Button>
            </>
          )}
        </div>
      ) : (
        !card.result && <p className="text-sm text-text-muted">No scorer yet. {mode === 'booker' ? 'Ask a friend on Matchify to keep the score of this game.' : ''}</p>
      )}

      {mode === 'booker' && canChooseScorer && !card.result && !card.scorer && !picking && (
        <Button variant="secondary" size="sm" onClick={() => setPicking(true)} icon={<UserRound size={14} />}>
          Ask someone to keep score
        </Button>
      )}

      {picking && (
        <div className="rounded-2xl border border-border p-3">
          <div className="flex items-center gap-2">
            <Search size={15} className="text-text-faint" aria-hidden="true" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search players by name"
              aria-label="Search for a scorer"
              className="h-9 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-faint"
            />
            <button type="button" onClick={() => setPicking(false)} aria-label="Close" className="rounded-full p-1 text-text-faint hover:text-text">
              <X size={15} />
            </button>
          </div>
          {debounced.trim().length >= 2 && (
            <ul className="mt-2 flex flex-col">
              {people.length === 0 && <li className="px-1 py-2 text-sm text-text-faint">No players match.</li>}
              {people.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => scoringService.ask(user, bookingId, p.id), `${p.name} has been asked`)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-left text-sm hover:bg-surface-raised"
                  >
                    <span className="text-text">{p.name}</span>
                    <span className="text-xs text-text-faint">{p.sports.map((s) => s.sportName).join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {mode === 'venue' &&
        (editing || !card.result ? (
          <ScoreForm initial={card.result} busy={busy} onSubmit={(input) => run(() => scoringService.record(user, bookingId, input), 'Score saved')} />
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            Correct the score
          </Button>
        ))}
    </div>
  );
}
