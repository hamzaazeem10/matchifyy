import { Link } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { aiService } from '@/services/aiService';
import { bookingLink } from '@/utils/ai';
import { formatDateLabel, formatPKR, formatTimeRange } from '@/utils/formatters';
import type { SlotSuggestion } from '@/types';

/** One suggested time, with why it was suggested and a link straight to booking it. */
export function SlotSuggestionItem({ s, kind }: { s: SlotSuggestion; kind: 'slot_suggestion' | 'alternative' }) {
  return (
    <li className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
          <CalendarClock size={15} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm text-text">
            {s.facilityName} · {s.courtName}
          </p>
          <p className="text-xs text-text-muted">
            {s.sport.name} · {formatDateLabel(s.date)}, {formatTimeRange(s.startTime, s.endTime)} · {formatPKR(s.price)}
            {s.pricingRule ? ` (${s.pricingRule})` : ''}
            {s.distanceKm ? ` · ${s.distanceKm} km` : ''}
          </p>
          {s.reasons.length > 0 && <p className="mt-0.5 text-xs text-text-faint">{s.reasons.join(' · ')}</p>}
        </div>
      </div>
      <Link
        to={bookingLink(s)}
        onClick={() => aiService.track(kind, 'opened')}
        className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text hover:border-brand/40 hover:text-brand"
        aria-label={`Book ${s.facilityName}, ${formatDateLabel(s.date)} at ${s.startTime}`}
      >
        Book
      </Link>
    </li>
  );
}
