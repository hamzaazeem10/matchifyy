import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './maps.css';
import { formatPKR } from '@/utils/formatters';
import { formatDistance } from '@/utils/geo';
import { DEFAULT_CENTER, DEFAULT_ZOOM, MAP_ATTRIBUTION, MAP_TILE_URL, directionsUrl } from '@/utils/mapConfig';
import type { GeoPoint, MapPin } from '@/types';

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
  return <TileLayer url={MAP_TILE_URL} attribution={MAP_ATTRIBUTION} />;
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
}

export function VenueMap({ pins, origin, radiusKm }: VenueMapProps) {
  const icon = useMemo(() => pinIcon(), []);
  const fit = useMemo(() => [...pins, ...(origin ? [origin] : [])], [pins, origin]);
  return (
    <div role="region" aria-label="Map of facilities">
    <MapContainer center={[DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]} zoom={DEFAULT_ZOOM} scrollWheelZoom className="h-[32rem] w-full rounded-2xl">
      <Tiles />
      <FitTo points={fit} />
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
