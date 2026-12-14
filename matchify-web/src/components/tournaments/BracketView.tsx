import { CalendarClock, Check } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { gameTimeLabel } from '@/utils/tournament';
import type { BracketMatch, BracketRound, BracketSide } from '@/types';

function Row({ side, score, won, lost }: { side: BracketSide | null; score?: number; won: boolean; lost: boolean }) {
  return (
    <div className={['flex items-center justify-between gap-3 px-3 py-2 text-sm', won ? 'bg-brand-soft font-medium text-text' : lost ? 'text-text-faint' : 'text-text'].join(' ')}>
      <span className="flex min-w-0 items-center gap-2">
        {side ? (
          <>
            <span className="w-4 shrink-0 text-center text-[11px] text-text-faint" title="Seed">
              {side.seed}
            </span>
            <span className="truncate">{side.teamName}</span>
            {won && <Check size={13} className="shrink-0 text-brand" aria-label="Winner" />}
          </>
        ) : (
          <span className="text-text-faint">To be decided</span>
        )}
      </span>
      <span className="tabular-nums">{score ?? ''}</span>
    </div>
  );
}

function MatchCard({
  match: m,
  roundName,
  onEnterResult,
  onSchedule,
}: {
  match: BracketMatch;
  roundName: string;
  onEnterResult?: (m: BracketMatch) => void;
  onSchedule?: (m: BracketMatch) => void;
}) {
  const decided = !!m.winnerId;
  const played = m.state === 'completed';
  const aName = m.a?.teamName ?? 'To be decided';
  const bName = m.b?.teamName ?? (m.bye ? 'Bye' : 'To be decided');
  return (
    <li
      className={['overflow-hidden rounded-xl border bg-surface-raised', m.state === 'ready' ? 'border-brand/40' : 'border-border'].join(' ')}
      aria-label={`${roundName}: ${aName} versus ${bName}${played ? (m.bye ? ', bye' : `, ${m.scoreA} to ${m.scoreB}${decided ? '' : ', draw'}`) : m.state === 'ready' ? ', ready to play' : ', waiting for earlier games'}`}
    >
      <div className="divide-y divide-border">
        <Row side={m.a} score={m.scoreA} won={decided && m.winnerId === m.a?.teamId} lost={decided && !m.bye && m.winnerId !== m.a?.teamId} />
        {m.bye && !m.b ? (
          <div className="px-3 py-2 text-xs italic text-text-faint">Bye (advances without playing)</div>
        ) : (
          <Row side={m.b} score={m.scoreB} won={decided && m.winnerId === m.b?.teamId} lost={decided && !m.bye && m.winnerId !== m.b?.teamId} />
        )}
      </div>
      {!m.bye && m.state !== 'completed' && (m.scheduledAt || onSchedule) && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-[11px] text-text-muted">
          <span className="flex items-center gap-1.5">
            <CalendarClock size={12} aria-hidden="true" />
            {m.scheduledAt ? gameTimeLabel(m.scheduledAt) : 'Time to be set'}
          </span>
          {onSchedule && (
            <button type="button" className="font-medium text-brand hover:underline" onClick={() => onSchedule(m)} aria-label={`Set the time: ${aName} versus ${bName}`}>
              {m.scheduledAt ? 'Change' : 'Set time'}
            </button>
          )}
        </div>
      )}
      {m.state === 'ready' && onEnterResult && (
        <div className="border-t border-border p-2">
          <Button size="sm" fullWidth onClick={() => onEnterResult(m)} aria-label={`Enter result: ${aName} versus ${bName}`}>
            Enter result
          </Button>
        </div>
      )}
      {m.state === 'ready' && !onEnterResult && <p className="border-t border-border px-3 py-1.5 text-[11px] text-brand">Ready to play</p>}
    </li>
  );
}

interface BracketViewProps {
  rounds: BracketRound[];
  onEnterResult?: (match: BracketMatch) => void;
  /** The host: set or move a game's time. */
  onSchedule?: (match: BracketMatch) => void;
}

/** Rounds side by side, scrolling sideways on small screens. Winners are ticked and losers dimmed, never colour alone. */
export function BracketView({ rounds, onEnterResult, onSchedule }: BracketViewProps) {
  return (
    <div tabIndex={0} className="relative overflow-x-auto pb-2">
      <div className="flex min-w-max gap-5">
        {rounds.map((r) => (
          <section key={r.round} aria-label={r.name} className="w-64 shrink-0">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-text-faint">{r.name}</h3>
            <ul className="flex flex-col justify-around gap-3" style={{ minHeight: '100%' }}>
              {r.matches.map((m) => (
                <MatchCard key={m.id} match={m} roundName={r.name} onEnterResult={onEnterResult} onSchedule={onSchedule} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
