import { Card, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { RELIABILITY_RULES } from '@/utils/reliability';
import type { ReliabilityBreakdown, ReliabilityTier } from '@/types';

const tierTone: Record<ReliabilityTier, 'brand' | 'info' | 'warning' | 'danger'> = { Excellent: 'brand', Good: 'info', Fair: 'warning', Low: 'danger' };
const barColor: Record<ReliabilityTier, string> = { Excellent: 'bg-brand', Good: 'bg-info', Fair: 'bg-warning', Low: 'bg-danger' };

export function ReliabilityCard({ reliability: r }: { reliability: ReliabilityBreakdown }) {
  return (
    <Card>
      <CardHeader title="Reliability" description="How dependable this player is about turning up" />
      <div className="flex items-end justify-between gap-4">
        <p className="font-display text-5xl font-extrabold tabular-nums text-text" aria-label={`Reliability score ${r.score} out of 100`}>
          {r.score}
          <span className="text-lg font-semibold text-text-faint"> / 100</span>
        </p>
        <Badge tone={tierTone[r.tier]} dot>
          {r.tier}
        </Badge>
      </div>
      <div role="progressbar" aria-label="Reliability score" aria-valuenow={r.score} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-2 overflow-hidden rounded-full bg-border">
        <div className={['h-full rounded-full transition-[width] duration-700', barColor[r.tier]].join(' ')} style={{ width: `${r.score}%` }} />
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          ['Attended', String(r.attended)],
          ['No-shows', String(r.noShows)],
          ['Reviews', r.reviewsCount === 0 ? '0' : `${r.reviewsCount} · ${r.averageRating?.toFixed(1)}★`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-surface-raised px-2 py-2.5">
            <dd className="text-sm font-semibold tabular-nums text-text">{value}</dd>
            <dt className="mt-0.5 text-[11px] text-text-muted">{label}</dt>
          </div>
        ))}
      </dl>

      {r.isNew && <p className="mt-3 text-xs text-text-muted">Just getting started. Everyone begins at {RELIABILITY_RULES.priorAttended * 20} and the score moves as matches are played.</p>}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-text-muted hover:text-text">How the score works</summary>
        <div className="mt-2 space-y-2 text-xs leading-relaxed text-text-muted">
          <p>It’s based on how often a player actually turns up to matches they joined. Organisers mark attendance once a match has been played.</p>
          <ul className="list-disc space-y-1 pl-4">
            <li>Everyone starts at 80, as if they’d already attended 4 of their first 5 matches.</li>
            <li>Each match attended raises the score.</li>
            <li>A no-show counts double against the player.</li>
            <li>Reviews from other players can move the score up or down by up to 8 points.</li>
          </ul>
          <p>Booking a court is separate from attendance: only turning up (or not) changes the score.</p>
        </div>
      </details>
    </Card>
  );
}
