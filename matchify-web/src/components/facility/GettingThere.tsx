import { useEffect, useState } from 'react';
import { Bike, Car, ExternalLink, LoaderCircle, MapPin, MousePointerClick, Navigation, X } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { RouteMap } from '@/components/map/LazyMaps';
import { LOCATION_PRESETS } from '@/data/locations';
import type { useUserLocation } from '@/hooks/useUserLocation';
import { ApiRequestError } from '@/services/api';
import { formatDuration, routeService, type RouteInfo, type TravelMode } from '@/services/routeService';
import { formatDistance, haversineKm } from '@/utils/geo';
import { directionsUrl, osmDirectionsUrl } from '@/utils/mapConfig';
import type { FacilityDetail } from '@/types';

type RouteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; route: RouteInfo }
  | { status: 'error'; message: string };

const MODES: { id: TravelMode; label: string; Icon: typeof Bike }[] = [
  { id: 'bike', label: 'Bike', Icon: Bike }, // motorbike: routed with a motorcycle profile
  { id: 'car', label: 'Car', Icon: Car },
];

function routeError(error: unknown, mode: TravelMode): string {
  const status = error instanceof ApiRequestError ? error.statusCode : undefined;
  if (status === 422) return 'No road route was found from that starting point. Try a different one.';
  if (status === 429) return 'Too many route requests just now. Wait a few minutes and try again.';
  if (status === 409) return 'This venue hasn’t set its exact map location yet, so a route can’t be worked out.';
  return mode === 'bike'
    ? 'Motorcycle distance and travel time aren’t available right now, so no bike estimate is shown. The map and directions still work.'
    : 'Car distance and travel time aren’t available right now. The map and directions still work.';
}

/**
 * Venue page, before booking: the address, a map with the venue and the player's starting point, the road route,
 * its distance and travel time by bike (motorcycle) or car, and directions links. Location is asked for only when the
 * player presses "Use my location"; an area or a point on the map can be chosen instead.
 */
export function GettingThere({ facility, where }: { facility: FacilityDetail; where: ReturnType<typeof useUserLocation> }) {
  const { location, locating, error: locateError, setLocation, locateDevice } = where;
  const [mode, setMode] = useState<TravelMode>('bike');
  const [picking, setPicking] = useState(false);
  const [state, setState] = useState<RouteState>({ status: 'idle' });

  const venue = facility.latitude !== undefined && facility.longitude !== undefined ? { lat: facility.latitude, lng: facility.longitude } : null;
  const address = [facility.address, facility.area, facility.region].filter((part, i, all) => part && all.indexOf(part) === i).join(', ');
  const canRoute = routeService.available();
  const originKey = location ? `${location.lat},${location.lng}` : '';

  useEffect(() => {
    if (!venue || !location || !canRoute) {
      setState({ status: 'idle' });
      return;
    }
    let live = true;
    setState({ status: 'loading' });
    routeService
      .route(facility.id, location, mode)
      .then((route) => live && setState({ status: 'ready', route }))
      .catch((error: unknown) => live && setState({ status: 'error', message: routeError(error, mode) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- originKey and the venue's id capture the inputs
  }, [facility.id, originKey, mode, canRoute, venue?.lat, venue?.lng]);

  const straightKm = venue && location ? haversineKm(location, venue) : null;
  const route = state.status === 'ready' ? state.route : null;
  // OpenStreetMap directions (primary, the app's own map data) start from the chosen point, rounded to about 11 m and
  // sent only when the player follows the link. The Google Maps link is a plain navigation link, no API or key: from a
  // device location it lets the phone use its own position.
  const start = location ? { lat: Math.round(location.lat * 1e4) / 1e4, lng: Math.round(location.lng * 1e4) / 1e4 } : undefined;
  const osmNavUrl = venue ? osmDirectionsUrl(venue, start) : null;
  const googleNavUrl = venue ? directionsUrl(venue, { mode, origin: location && location.source !== 'device' ? start : undefined }) : null;
  const presetValue = location ? (location.source === 'preset' ? location.label : '__custom') : '';

  return (
    <Card>
      <CardHeader title="Getting there" />
      <p className="flex items-start gap-2 text-sm text-text">
        <MapPin size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
        <span>{address}</span>
      </p>

      {!venue ? (
        <p role="note" className="mt-4 rounded-xl bg-surface-raised p-3 text-sm text-text-muted">
          This venue hasn’t set its exact location on the map yet. Use the address above, or{' '}
          <a href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand hover:underline">
            search for it on OpenStreetMap
          </a>
          .
        </p>
      ) : (
        <>
          {/* Starting point */}
          <div className="mt-4 flex flex-col gap-2 rounded-2xl bg-surface-raised p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <Button variant="secondary" size="sm" disabled={locating} onClick={locateDevice} icon={locating ? <LoaderCircle size={14} className="animate-spin" /> : <Navigation size={14} />}>
                {locating ? 'Locating…' : 'Use my location'}
              </Button>
              <Select aria-label="Or choose your starting area" value={presetValue} onChange={(e) => {
                if (e.target.value === '') setLocation(null);
                else if (e.target.value !== '__custom') setLocation(LOCATION_PRESETS.find((p) => p.label === e.target.value) ?? null);
              }} className="sm:w-60">
                <option value="">Choose a starting area</option>
                {location && location.source !== 'preset' && <option value="__custom">{location.label}</option>}
                {LOCATION_PRESETS.map((p) => (
                  <option key={p.label} value={p.label}>
                    {p.label}
                  </option>
                ))}
              </Select>
              <Button variant={picking ? 'primary' : 'ghost'} size="sm" aria-pressed={picking} icon={<MousePointerClick size={14} />} onClick={() => setPicking((p) => !p)}>
                {picking ? 'Click the map…' : 'Pick on map'}
              </Button>
              {location && (
                <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={() => setLocation(null)}>
                  Clear
                </Button>
              )}
            </div>
            {locateError ? (
              <p role="alert" className="text-xs text-warning">{locateError}</p>
            ) : (
              <p className="text-xs text-text-faint">
                {location
                  ? `Starting from: ${location.label}.`
                  : 'Share your location (asked once, never tracked) or choose a starting point to see the road distance and travel time.'}{' '}
                Your position stays on this device; only a rounded point is sent to work out the route.
              </p>
            )}
          </div>

          {/* Mode switch */}
          <div role="radiogroup" aria-label="Travel by" className="mt-4 inline-flex self-start rounded-full bg-surface-raised p-1">
            {MODES.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mode === id}
                onClick={() => setMode(id)}
                className={['inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition-colors', mode === id ? 'bg-brand text-on-brand' : 'text-text-muted hover:text-text'].join(' ')}
              >
                <Icon size={15} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>

          {/* Distance and time */}
          <div aria-live="polite" className="mt-3 min-h-[3.5rem]">
            {!location ? null : !canRoute ? (
              <p className="text-sm text-text-muted">
                About <strong className="text-text">{formatDistance(straightKm!)}</strong> in a straight line. Road distance and travel time need the live server.
              </p>
            ) : state.status === 'loading' ? (
              <p className="flex items-center gap-2 text-sm text-text-muted">
                <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> Working out the {mode === 'bike' ? 'bike' : 'car'} route…
              </p>
            ) : state.status === 'error' ? (
              <p role="alert" className="text-sm text-warning">
                {state.message}
                {straightKm !== null && <span className="block text-text-muted">Straight-line distance: about {formatDistance(straightKm)} (not the road distance).</span>}
              </p>
            ) : route ? (
              <div>
                <dl className="grid grid-cols-2 gap-3 sm:max-w-sm">
                  <div className="rounded-2xl bg-surface-raised p-3">
                    <dt className="text-xs text-text-muted">Road distance</dt>
                    <dd className="mt-0.5 font-display text-xl font-semibold text-text">{formatDistance(route.distanceMeters / 1000)}</dd>
                  </div>
                  <div className="rounded-2xl bg-surface-raised p-3">
                    <dt className="text-xs text-text-muted">{mode === 'bike' ? 'By motorbike' : 'By car'}</dt>
                    <dd className="mt-0.5 font-display text-xl font-semibold text-text">{formatDuration(route.durationSeconds)}</dd>
                  </div>
                </dl>
                <p className="mt-1 text-xs text-text-faint">Typical time without live traffic. {route.attribution}.</p>
              </div>
            ) : null}
          </div>

          <div className="mt-2">
            <RouteMap
              venue={venue}
              name={facility.name}
              origin={location}
              path={route?.path ?? null}
              onPickOrigin={picking ? (p) => { setPicking(false); setLocation({ label: 'Point chosen on the map', lat: p.lat, lng: p.lng, source: 'map' }); } : undefined}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <a href={osmNavUrl!} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full bg-brand px-5 font-semibold text-on-brand hover:bg-brand-dim">
              <Navigation size={15} aria-hidden="true" /> Get directions <ExternalLink size={13} aria-hidden="true" /> <span className="sr-only">(opens OpenStreetMap directions in a new tab)</span>
            </a>
            <a href={googleNavUrl!} target="_blank" rel="noopener noreferrer" className="text-text-muted hover:underline">
              Navigate in the Google Maps app
            </a>
          </div>
        </>
      )}
    </Card>
  );
}
