import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Info, MapPin } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { FacilityMap } from '@/components/map/LazyMaps';
import { DataAttribution, DiscoveredTag, VerificationBadge } from '@/components/explore/DiscoveredParts';
import { ApiRequestError } from '@/services/api';
import { discoveredService } from '@/services/discoveredService';
import { DISCOVERED_NOTICE, VERIFICATION } from '@/utils/discovered';
import type { DiscoveredDetail } from '@/types';

const backLink = (
  <Link to="/explore" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text">
    <ArrowLeft size={15} aria-hidden="true" /> All discovered places
  </Link>
);

/** One row of facts, shown only when the source states it. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border py-2.5 last:border-0 sm:flex-row sm:gap-4">
      <dt className="w-36 shrink-0 text-xs text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-text">{children}</dd>
    </div>
  );
}

type State = { id: string; facility?: DiscoveredDetail; status: 'ready' | 'notfound' | 'error' };

export function ExploreDetail() {
  const { id = '' } = useParams();
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    discoveredService
      .get(id)
      .then((facility) => active && setState({ id, facility, status: 'ready' }))
      .catch((err) => active && setState({ id, status: err instanceof ApiRequestError && err.statusCode === 404 ? 'notfound' : 'error' }));
    return () => {
      active = false;
    };
  }, [id, attempt]);

  const current = state?.id === id ? state : null;
  if (!current) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading place">
        {backLink}
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (current.status !== 'ready' || !current.facility) {
    return (
      <div className="flex flex-col gap-6">
        {backLink}
        {current.status === 'notfound' ? (
          <ErrorState title="Place not found" description="This link doesn't match a discovered place." />
        ) : (
          <ErrorState title="We couldn't load this place" onRetry={() => setAttempt((a) => a + 1)} />
        )}
      </div>
    );
  }

  const f = current.facility;
  const v = VERIFICATION[f.verification];
  const access = f.access && { yes: 'Public (as tagged)', permissive: 'Open with permission (as tagged)', customers: 'Customers only', private: 'Private', members: 'Members only', no: 'No access' }[f.access];
  // Only facts the sources state; a missing one is left out, never filled in.
  const website = f.website && /^https?:\/\//i.test(f.website) ? f.website : null;
  const facts: { label: string; value: ReactNode; show: boolean }[] = [
    { label: 'City', value: f.city, show: true },
    { label: 'Area', value: <>{f.area}{f.areaSource === 'nearest-osm-place' ? <span className="text-text-faint"> (nearest mapped locality)</span> : null}</>, show: Boolean(f.area) },
    { label: 'Address', value: f.address, show: Boolean(f.address) },
    { label: 'Type', value: <span className="capitalize">{f.facilityType}</span>, show: true },
    { label: 'Sports', value: f.sports.join(', '), show: f.sports.length > 0 },
    { label: 'Indoor or outdoor', value: f.indoor ? 'Indoor' : 'Outdoor', show: f.indoor !== null },
    { label: 'Surface', value: f.surface, show: Boolean(f.surface) },
    { label: 'Amenities (as tagged)', value: f.amenities.join(', '), show: f.amenities.length > 0 },
    { label: 'Access', value: access, show: Boolean(access) },
    { label: 'Phone', value: f.phone && <a href={`tel:${f.phone.replace(/[^\d+]/g, '')}`} className="text-brand hover:underline">{f.phone}</a>, show: Boolean(f.phone) },
    {
      label: 'Website',
      value: website && (
        <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-brand hover:underline">
          {website.replace(/^https?:\/\//i, '')} <ExternalLink size={12} aria-hidden="true" />
        </a>
      ),
      show: Boolean(website),
    },
    { label: 'Part of', value: f.parent && <Link to={`/explore/${f.parent.id}`} className="text-brand hover:underline">{f.parent.name}</Link>, show: Boolean(f.parent) },
    {
      label: 'Places inside',
      value: (
        <span className="flex flex-col">
          {f.contains.map((c) => (
            <Link key={c.id} to={`/explore/${c.id}`} className="text-brand hover:underline">
              {c.name}
            </Link>
          ))}
        </span>
      ),
      show: f.contains.length > 0,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {backLink}

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <DiscoveredTag />
          <VerificationBadge value={f.verification} />
        </div>
        <h1 className="page-title">{f.name}</h1>
        {f.nameUr && (
          <p dir="rtl" lang="ur" className="text-lg text-text-muted">
            {f.nameUr}
          </p>
        )}
        <p className="flex items-center gap-1 text-sm text-text-muted">
          <MapPin size={14} aria-hidden="true" /> {[f.area, f.city].filter(Boolean).join(', ')}
        </p>
      </section>

      <div role="note" className="flex gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text-muted">
        <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-text-faint" />
        <p>{DISCOVERED_NOTICE}</p>
      </div>

      {f.registeredVenue ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm">
          <p className="text-text">
            This place is listed on Matchify as <strong>{f.registeredVenue.name}</strong>.
          </p>
          <Link to={`/discover/${f.registeredVenue.id}`} className="inline-flex min-h-11 items-center rounded-full bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
            View courts and times
          </Link>
        </div>
      ) : f.possibleVenue ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm">
          <p className="text-text-muted">
            A Matchify venue {f.possibleVenue.metres} m away has a similar name: <strong className="text-text">{f.possibleVenue.name}</strong>. It may be this place; that hasn’t been confirmed.
          </p>
          <Link to={`/discover/${f.possibleVenue.id}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-text hover:bg-surface-raised">
            View that venue
          </Link>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="What the map data says" description="Only what the sources state. Anything not listed is unknown." />
            <dl>
              {facts
                .filter((x) => x.show)
                .map((x) => (
                  <Fact key={x.label} label={x.label}>
                    {x.value}
                  </Fact>
                ))}
            </dl>
          </Card>

          {f.courts.length > 0 && (
            <Card>
              <CardHeader title="Courts and pitches mapped here" description="As drawn on OpenStreetMap. Whether they can be used or booked is not known." />
              <ul className="flex flex-col gap-2">
                {f.courts.map((c, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm">
                    <span className="text-text">{c.name ?? (c.sports.length ? `${c.sports.join(' / ')} court or pitch` : 'Court or pitch (sport not stated)')}</span>
                    {c.name && c.sports.map((s) => <Badge key={s}>{s}</Badge>)}
                    {c.surface && <span className="text-xs text-text-muted">· {c.surface}</span>}
                    {c.floodlit === true && <span className="text-xs text-text-muted">· floodlit</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <CardHeader title="How sure is this?" />
            <p className="flex flex-wrap items-center gap-2 text-sm text-text">
              <VerificationBadge value={f.verification} /> {v.meaning}
            </p>
            {f.verificationNotes.length > 0 && (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-text-muted">
                {f.verificationNotes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <aside aria-label="Location and sources" className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Location" />
            <FacilityMap point={{ lat: f.latitude, lng: f.longitude }} name={f.name} />
            <p className="mt-2 text-xs text-text-faint">
              {f.latitude.toFixed(5)}, {f.longitude.toFixed(5)}
            </p>
          </Card>
          <Card>
            <CardHeader title="Sources" />
            <ul className="flex flex-col gap-3 text-sm">
              {f.sources.map((s) => (
                <li key={`${s.source}-${s.id}`}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
                    {s.source} {s.id} <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  <p className="text-xs text-text-faint">
                    Read {s.retrievedOn} · {s.licence}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
          <DataAttribution />
        </aside>
      </div>
    </div>
  );
}
