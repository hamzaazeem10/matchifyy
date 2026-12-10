import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { MapPin, Star } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { formatPKR } from '@/utils/formatters';
import { aiService } from '@/services/aiService';
import type { DiscoverFacility } from '@/types';

/** `reasons` (from the recommender) says why each one was picked; without it these are simply the top-rated. */
export function RecommendedFacilities({ facilities, reasons }: { facilities: DiscoverFacility[]; reasons?: Record<string, string[]> }) {
  return (
    <Card>
      <CardHeader
        title="Recommended facilities"
        description={reasons ? 'Picked for you from where players like you book' : 'Top-rated places to play'}
        action={
          <Link to="/recommendations" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand hover:underline">
            All picks <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {facilities.map((f) => (
          <Link
            key={f.id}
            to={`/discover/${f.id}`}
            onClick={() => reasons && aiService.track('recommendation', 'opened')}
            className="block overflow-hidden rounded-xl border border-border bg-surface-raised transition-colors hover:border-brand/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            <div className="flex h-24 items-end bg-gradient-to-br from-brand/25 via-surface-hover to-surface-raised p-3">
              <span className="font-display text-2xl font-extrabold text-text/20" aria-hidden="true">
                {f.name
                  .split(' ')
                  .map((w) => w[0])
                  .slice(0, 2)
                  .join('')}
              </span>
            </div>
            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm text-text">{f.name}</h3>
                <span className="flex items-center gap-1 text-xs text-warning">
                  <Star size={12} fill="currentColor" /> {f.rating.toFixed(1)}
                </span>
              </div>
              <p className="mt-1 flex items-center gap-1 text-xs text-text-muted">
                <MapPin size={12} /> {f.area}, {f.region}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {f.sports.map((s) => (
                  <Badge key={s.id}>{s.name}</Badge>
                ))}
              </div>
              {reasons?.[f.id]?.length ? <p className="mt-2 text-xs text-brand">{reasons[f.id]!.join(' · ')}</p> : null}
              <p className="mt-3 text-xs text-text-muted">
                From <span className="font-semibold text-text">{formatPKR(f.startingPricePerHour)}</span> / hr
              </p>
            </div>
          </Link>
        ))}
      </div>
    </Card>
  );
}
