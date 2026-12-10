import { Link } from 'react-router-dom';
import { BadgeCheck, CircleHelp, MapPin, ShieldQuestion } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { OSM_ATTRIBUTION_HTML, VERIFICATION } from '@/utils/discovered';
import type { DiscoveredSummary, DiscoveredVerification } from '@/types';

const ICONS = { verified: BadgeCheck, partially_verified: CircleHelp, unverified: ShieldQuestion } as const;

export function VerificationBadge({ value }: { value: DiscoveredVerification }) {
  const v = VERIFICATION[value];
  const Icon = ICONS[value];
  return (
    <span title={v.meaning} className="inline-flex">
      <Badge tone={v.tone}>
        <Icon size={12} aria-hidden="true" className="mr-1 inline" />
        {v.label}
      </Badge>
    </span>
  );
}

/** "Discovered place": never shown as, or styled like, a bookable Matchify venue. */
export function DiscoveredTag() {
  return <span className="rounded-full border border-dashed border-border-strong px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wider text-text-muted">Discovered place</span>;
}

/** The attribution OpenStreetMap's licence asks for, wherever its data is shown. */
export function DataAttribution({ asOf }: { asOf?: string | null }) {
  return (
    <p className="text-xs text-text-faint">
      Facility data{' '}
      <a href={OSM_ATTRIBUTION_HTML.href} target="_blank" rel="noopener noreferrer" className="underline hover:text-text-muted">
        {OSM_ATTRIBUTION_HTML.text}
      </a>{' '}
      (ODbL) and Wikidata (CC0){asOf ? `, as of ${asOf.slice(0, 10)}` : ''}.
    </p>
  );
}

export function DiscoveredCard({ facility: f }: { facility: DiscoveredSummary }) {
  const where = [f.area, f.city].filter(Boolean).join(', ');
  return (
    <Link
      to={`/explore/${f.id}`}
      className="group flex flex-col gap-3 rounded-3xl border border-dashed border-border-strong bg-surface p-5 transition-colors hover:border-brand/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <span className="sr-only">{`${f.name}, ${where}. `}</span>
      <div className="flex flex-wrap items-center gap-2">
        <DiscoveredTag />
        <VerificationBadge value={f.verification} />
      </div>
      <div>
        <h3 className="font-display text-lg font-semibold uppercase leading-tight text-text group-hover:text-brand">{f.name}</h3>
        <p className="mt-1 flex items-center gap-1 text-xs text-text-muted">
          <MapPin size={12} aria-hidden="true" /> {where}
        </p>
        <p className="mt-1 text-xs capitalize text-text-muted">{f.facilityType}</p>
      </div>
      {f.sports.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {f.sports.slice(0, 4).map((s) => (
            <Badge key={s}>{s}</Badge>
          ))}
          {f.sports.length > 4 && <Badge>+{f.sports.length - 4} more</Badge>}
        </div>
      ) : (
        <p className="text-xs text-text-faint">Sports not stated in the source</p>
      )}
      <div className="mt-auto flex flex-col gap-1 border-t border-border pt-3 text-xs">
        {f.courtsCount > 0 && <p className="text-text-muted">{f.courtsCount === 1 ? '1 court or pitch mapped' : `${f.courtsCount} courts or pitches mapped`}</p>}
        {f.registeredVenue ? (
          <p className="font-medium text-brand">Listed on Matchify as {f.registeredVenue.name}</p>
        ) : f.possibleVenue ? (
          <p className="text-text-muted">May be the Matchify venue {f.possibleVenue.name}</p>
        ) : (
          <p className="text-text-faint">Booking not available on Matchify</p>
        )}
      </div>
    </Link>
  );
}
