import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { aiService } from '@/services/aiService';
import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails, NoShowScore } from '@/types';

/**
 * The chance this booking ends in a no-show, with the reasons. Only for upcoming bookings, and silent when it can't be
 * worked out: a missing estimate must never get in the owner's way.
 */
export function NoShowRisk({ booking }: { booking: BookingWithDetails }) {
  const [score, setScore] = useState<NoShowScore | null>(null);
  const eligible = (booking.status === 'pending' || booking.status === 'confirmed') && !hasTimePassed(booking.booking_date, booking.start_time);

  useEffect(() => {
    if (!eligible) return;
    let active = true;
    aiService
      .noShow([booking.id])
      .then((r) => active && setScore(r[0] ?? null))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [eligible, booking.id]);

  if (!eligible || !score) return null;
  const unknown = score.level === 'Unknown' || score.probability === null;
  const tone = unknown ? 'neutral' : score.level === 'High' ? 'danger' : score.level === 'Medium' ? 'warning' : 'brand';
  return (
    <div aria-label="No-show risk" className="mt-3 rounded-lg border border-border bg-surface-raised px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-xs text-text-muted">
          <Sparkles size={12} aria-hidden="true" /> No-show risk
        </p>
        <span className="flex items-center gap-1.5">
          {score.confirmed && <Badge tone="info">Confirmed coming</Badge>}
          <Badge tone={tone} dot>
            {unknown ? 'Not enough history' : score.level}
          </Badge>
        </span>
      </div>
      {unknown ? (
        <p className="mt-1 text-sm text-text">This player has no attendance record yet, so there’s no estimate. That isn’t a sign of risk.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-text">Estimated {Math.round(score.probability! * 100)}% chance this player doesn’t turn up.</p>
          {score.reasons.length > 0 && <p className="mt-0.5 text-xs text-text-muted">Based on: {score.reasons.join(', ')}.</p>}
        </>
      )}
      {score.confirmed && <p className="mt-1 text-xs text-text-muted">The player tapped “I’m coming” for this booking.</p>}
      <p className="mt-1 text-xs text-text-faint">
        {score.level === 'High' && !score.confirmed ? 'We’ll remind them 2 hours before. You could ask for payment in advance. ' : ''}
        {unknown ? '' : score.source === 'model' ? 'From Matchify’s no-show model. ' : 'An estimate from their attendance record (the AI model is unavailable). '}
        A hint, not a decision.
      </p>
    </div>
  );
}
