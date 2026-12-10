import { Link } from 'react-router-dom';
import { Info, MapPinned } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import type { RecommendationResult } from '@/types';

const VERIFICATION: Record<string, string> = { verified: 'Confirmed by two sources', partially_verified: 'Partly confirmed', unverified: 'One source' };

/**
 * Sports places on the map near the player that are not on Matchify. Kept visibly apart from the recommendations:
 * no prices, ratings or slots (the data has none), and never a booking button.
 */
export function NearbyPlaces({ nearby, label }: { nearby: NonNullable<RecommendationResult['nearbyUnlisted']>; label: string }) {
  if (!nearby.places.length) return null;
  return (
    <Card>
      <CardHeader title="On the map nearby" description={`Sports places within ${nearby.radiusKm} km of ${label} that aren’t on Matchify yet.`} />
      <p className="mb-4 flex items-start gap-2 rounded-2xl bg-surface-raised px-4 py-3 text-sm text-text-muted">
        <Info size={16} className="mt-0.5 shrink-0 text-info" aria-hidden="true" />
        These can’t be booked here: they have no owner on Matchify, so there are no prices, ratings or open slots for them.
      </p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {nearby.places.map((p) => (
          <li key={p.id}>
            <Link
              to={p.path}
              className="flex h-full items-start gap-3 rounded-2xl border border-dashed border-border-strong bg-surface p-4 transition-colors hover:border-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-raised text-text-muted">
                <MapPinned size={16} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-text">{p.name}</span>
                <span className="block text-xs text-text-muted">
                  {[p.area, p.city].filter(Boolean).join(', ')} · {p.distanceKm} km
                </span>
                {p.sports.length > 0 && <span className="mt-1 block text-xs text-text-muted">{p.sports.join(' · ')}</span>}
                <span className="mt-2 inline-flex rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-text-faint">
                  Not bookable · {VERIFICATION[p.verification] ?? p.verification}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-text-faint">{nearby.attribution}</p>
    </Card>
  );
}
