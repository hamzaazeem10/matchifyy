import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './maps.css';
import { formatPKR } from '@/utils/formatters';
import { formatDistance } from '@/utils/geo';
import { DEFAULT_CENTER, DEFAULT_ZOOM, MAP_ATTRIBUTION, MAP_MAX_ZOOM, USING_DEFAULT_TILES, directionsUrl, osmUrl, tileUrlFor } from '@/utils/mapConfig';
import { currentTheme, onThemeChange } from '@/utils/theme';
import type { DiscoveredPoint, GeoBounds, GeoPoint, MapPin } from '@/types';
import { VERIFICATION } from '@/utils/discovered';

/*
 * Maps (Leaflet). This module is loaded on demand (see LazyMaps.tsx), so the map library only downloads when a
 * map is actually shown. Markers are HTML pins styled like the app, so no image assets are needed.
 */

const pinIcon = (selected = false) =>
  L.divIcon({
    className: 'matchify-pin',
    html: `<span class="matchify-pin__dot${selected ? ' matchify-pin__dot--selected' : ''}"></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -26],
  });

function Tiles() {
  const [theme, setTheme] = useState(() => currentTheme());
  useEffect(() => onThemeChange(setTheme), []);
  // key: a new layer when the theme changes, so Leaflet loads the other style.
  return (
    <TileLayer
      key={theme}
      url={tileUrlFor(theme)}
      attribution={MAP_ATTRIBUTION}
      maxZoom={MAP_MAX_ZOOM}
      className={theme === 'dark' && USING_DEFAULT_TILES ? 'matchify-tiles-dark' : undefined}
    />
  );
}

/** Fits the view to the points whenever they change. */
function FitTo({ points, padding = 40 }: { points: GeoPoint[]; padding?: number }) {
  const map = useMap();
  const key = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) map.setView([points[0].lat, points[0].lng], Math.max(map.getZoom(), 13));
    else map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [padding, padding], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the points
  }, [map, key, padding]);
  return null;
}

// ------------------------------------------------------------------ Discover: every matching facility
interface VenueMapProps {
  pins: MapPin[];
  origin?: GeoPoint;
  radiusKm?: number;
  /** Called with the visible area after the user pans or zooms (for "Search this area"). */
  onAreaChange?: (b: GeoBounds) => void;
  /** Fit the view to the pins (off after an area search, so the map stays where the user put it). */
  fit?: boolean;
}

/**
 * Reports the visible area after the USER moves the map: a drag, wheel or pinch zoom, keyboard, or the zoom buttons.
 * Moves the map makes by itself (fitting to results, resizing) have no user input before them, so they're ignored.
 */
function AreaWatcher({ onChange }: { onChange: (b: GeoBounds) => void }) {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    let touchedAt = 0;
    const touched = () => {
      touchedAt = Date.now();
    };
    const events = ['pointerdown', 'pointerup', 'wheel', 'keydown', 'touchstart', 'touchend'] as const; // lifting counts too: a slow drag
    events.forEach((e) => el.addEventListener(e, touched, { passive: true }));
    const onMoveEnd = () => {
      if (Date.now() - touchedAt > 2500) return;
      const b = map.getBounds();
      const r = (n: number) => Math.round(n * 1e5) / 1e5;
      onChange({ minLat: r(b.getSouth()), maxLat: r(b.getNorth()), minLng: r(b.getWest()), maxLng: r(b.getEast()) });
    };
    map.on('moveend', onMoveEnd);
    return () => {
      events.forEach((e) => el.removeEventListener(e, touched));
      map.off('moveend', onMoveEnd);
    };
  }, [map, onChange]);
  return null;
}

export function VenueMap({ pins, origin, radiusKm, onAreaChange, fit: shouldFit = true }: VenueMapProps) {
  const icon = useMemo(() => pinIcon(), []);
  const fit = useMemo(() => [...pins, ...(origin ? [origin] : [])], [pins, origin]);
  return (
    <div role="region" aria-label="Map of facilities">
    <MapContainer center={[DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]} zoom={DEFAULT_ZOOM} scrollWheelZoom className="h-[32rem] w-full rounded-2xl">
      <Tiles />
      {shouldFit && <FitTo points={fit} />}
      {onAreaChange && <AreaWatcher onChange={onAreaChange} />}
      {origin && (
        <>
          {radiusKm !== undefined && <Circle center={[origin.lat, origin.lng]} radius={radiusKm * 1000} pathOptions={{ color: '#4c9eeb', weight: 1, fillOpacity: 0.08 }} />}
          <CircleMarker center={[origin.lat, origin.lng]} radius={7} pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#4c9eeb', fillOpacity: 1 }}>
            <Popup>Your location</Popup>
          </CircleMarker>
        </>
      )}
      {pins.map((p) => (
        <Marker key={p.id} position={[p.lat, p.lng]} icon={icon} title={p.name} alt={p.name} keyboard>
          <Popup>
            <div className="matchify-popup">
              <p className="matchify-popup__title">{p.name}</p>
              <p className="matchify-popup__meta">
                {p.area}, {p.region}
                {p.distanceKm !== undefined ? ` · ${formatDistance(p.distanceKm)} away` : ''}
              </p>
              <p className="matchify-popup__meta">{p.sports.join(', ')}</p>
              <p className="matchify-popup__meta">
                From {formatPKR(p.startingPricePerHour)}/hr{p.reviewsCount > 0 ? ` · ★ ${p.rating.toFixed(1)} (${p.reviewsCount})` : ''}
              </p>
              <Link to={`/discover/${p.id}`} className="matchify-popup__link">
                View courts and times
              </Link>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
    </div>
  );
}

// ------------------------------------------------------------------ Facility page: one pin
export function FacilityMap({ point, name }: { point: GeoPoint; name: string }) {
  const icon = useMemo(() => pinIcon(true), []);
  return (
    <div role="region" aria-label={`Map showing ${name}`}>
    <MapContainer center={[point.lat, point.lng]} zoom={15} scrollWheelZoom={false} className="h-56 w-full rounded-xl">
      <Tiles />
      <Marker position={[point.lat, point.lng]} icon={icon} title={name} alt={name}>
        <Popup>
          <div className="matchify-popup">
            <p className="matchify-popup__title">{name}</p>
            <a href={directionsUrl(point)} target="_blank" rel="noopener noreferrer" className="matchify-popup__link">
              Get directions
            </a>
          </div>
        </Popup>
      </Marker>
    </MapContainer>
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      <a href={directionsUrl(point)} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand hover:underline">
        Get directions
      </a>
      <a href={osmUrl(point)} target="_blank" rel="noopener noreferrer" className="text-text-muted hover:underline">
        View on OpenStreetMap
      </a>
    </p>
    </div>
  );
}

// ------------------------------------------------------------------ Venue page: getting there (venue, start point, road route)
interface RouteMapProps {
  venue: GeoPoint;
  name: string;
  /** The player's starting point, when they have shared or chosen one. */
  origin?: GeoPoint | null;
  /** The road path as [lat, lng] pairs. Not drawn when absent: no straight line is ever passed off as a route. */
  path?: [number, number][] | null;
  /** When set, a click on the map chooses the starting point. */
  onPickOrigin?: (p: GeoPoint) => void;
}

export function RouteMap({ venue, name, origin, path, onPickOrigin }: RouteMapProps) {
  const icon = useMemo(() => pinIcon(true), []);
  const fit = useMemo(() => {
    const pts: GeoPoint[] = [venue];
    if (origin) pts.push(origin);
    for (const [lat, lng] of path ?? []) pts.push({ lat, lng });
    return pts;
  }, [venue, origin, path]);
  return (
    <div role="region" aria-label={`Map showing ${name}${origin ? ' and your starting point' : ''}`}>
      <MapContainer center={[venue.lat, venue.lng]} zoom={15} scrollWheelZoom={false} className={['h-72 w-full rounded-xl sm:h-80', onPickOrigin ? 'cursor-crosshair' : ''].join(' ')}>
        <Tiles />
        <FitTo points={fit} />
        {onPickOrigin && <ClickToPlace onPick={onPickOrigin} />}
        {path && path.length > 1 && <Polyline positions={path} pathOptions={{ className: 'matchify-route', weight: 5, opacity: 0.9 }} />}
        {origin && (
          <CircleMarker center={[origin.lat, origin.lng]} radius={8} pathOptions={{ className: 'matchify-origin', weight: 3, fillOpacity: 1 }}>
            <Popup>Your starting point</Popup>
          </CircleMarker>
        )}
        <Marker position={[venue.lat, venue.lng]} icon={icon} title={name} alt={name}>
          <Popup>
            <p className="matchify-popup__title">{name}</p>
          </Popup>
        </Marker>
      </MapContainer>
    </div>
  );
}

// ------------------------------------------------------------------ Explore: discovered places, and registered venues
/** Discovered places are hollow circles, coloured by how well they are confirmed (utils/discovered); venues keep their pin. */

interface ExploreMapProps {
  points: DiscoveredPoint[];
  /** Registered Matchify venues (owner-listed, approved), drawn as pins. */
  venues: MapPin[];
}

/**
 * Both layers on one map. A discovered place that is already a registered venue (linked, or at the same spot under a
 * similar name: see the API) is drawn once, as the venue.
 */
export function ExploreMap({ points, venues }: ExploreMapProps) {
  const icon = useMemo(() => pinIcon(), []);
  const shownVenueIds = new Set(venues.map((v) => v.id));
  const discovered = points.filter((p) => !(p.sameAsVenueId && shownVenueIds.has(p.sameAsVenueId)));
  const fit = useMemo(() => [...points.map((p) => ({ lat: p.lat, lng: p.lng })), ...venues], [points, venues]);
  return (
    <div role="region" aria-label="Map of sports facilities">
      <MapContainer center={[DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]} zoom={DEFAULT_ZOOM} scrollWheelZoom className="h-[32rem] w-full rounded-2xl">
        <Tiles />
        <FitTo points={fit} />
        {discovered.map((p) => (
          <CircleMarker
            key={p.id}
            center={[p.lat, p.lng]}
            radius={7}
            pathOptions={{ color: VERIFICATION[p.verification].color, weight: 3, fillColor: '#ffffff', fillOpacity: 0.85 }}
          >
            <Popup>
              <div className="matchify-popup">
                <p className="matchify-popup__title">{p.name}</p>
                <p className="matchify-popup__meta">{[p.area, p.city].filter(Boolean).join(', ')}</p>
                {p.sports.length > 0 && <p className="matchify-popup__meta">{p.sports.join(', ')}</p>}
                <p className="matchify-popup__meta">Discovered place · {VERIFICATION[p.verification].label.toLowerCase()} · booking not confirmed</p>
                <Link to={`/explore/${p.id}`} className="matchify-popup__link">
                  View details
                </Link>
              </div>
            </Popup>
          </CircleMarker>
        ))}
        {venues.map((v) => (
          <Marker key={`venue-${v.id}`} position={[v.lat, v.lng]} icon={icon} title={v.name} alt={v.name} keyboard>
            <Popup>
              <div className="matchify-popup">
                <p className="matchify-popup__title">{v.name}</p>
                <p className="matchify-popup__meta">
                  {v.area}, {v.region}
                </p>
                <p className="matchify-popup__meta">Matchify venue · bookable</p>
                <Link to={`/discover/${v.id}`} className="matchify-popup__link">
                  View courts and times
                </Link>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

// ------------------------------------------------------------------ Owner form: place the facility
function ClickToPlace({ onPick }: { onPick: (p: GeoPoint) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

/** Click the map (or drag the pin) to set where the facility is. Coordinates are rounded to about 1 m. */
export function PinPicker({ value, onChange }: { value: GeoPoint | null; onChange: (p: GeoPoint) => void }) {
  const icon = useMemo(() => pinIcon(true), []);
  const round = (p: GeoPoint) => ({ lat: Math.round(p.lat * 1e5) / 1e5, lng: Math.round(p.lng * 1e5) / 1e5 });
  const start = value ?? DEFAULT_CENTER;
  return (
    <div role="region" aria-label="Map: click to place your facility">
    <MapContainer center={[start.lat, start.lng]} zoom={value ? 15 : DEFAULT_ZOOM} scrollWheelZoom className="h-64 w-full rounded-xl">
      <Tiles />
      <ClickToPlace onPick={(p) => onChange(round(p))} />
      {value && (
        <>
          <FitTo points={[value]} />
          <Marker
            position={[value.lat, value.lng]}
            icon={icon}
            draggable
            title="Facility location (drag to adjust)"
            alt="Facility location"
            eventHandlers={{
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                onChange(round({ lat: ll.lat, lng: ll.lng }));
              },
            }}
          />
        </>
      )}
    </MapContainer>
    </div>
  );
}
