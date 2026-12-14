import type { GeoPoint } from '@/types';

/**
 * Map tiles: OpenStreetMap's standard tiles by default, free and without an API key (attribution required, and fine
 * for an app of this size under the OSM tile usage policy: https://operations.osmfoundation.org/policies/tiles/).
 * OSM has one style; in the dark theme it is darkened with a CSS filter (.matchify-tiles-dark in index.css).
 * For heavy traffic, set VITE_MAP_TILE_URL (used for both themes, no filter) to a provider you have an account with,
 * and VITE_MAP_ATTRIBUTION to what it requires.
 */
const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_TILE_URL: string = import.meta.env.VITE_MAP_TILE_URL || OSM_TILE_URL;
/** True when using the default OSM tiles (so the dark theme darkens them). */
export const USING_DEFAULT_TILES = !import.meta.env.VITE_MAP_TILE_URL;
export const MAP_MAX_ZOOM = 19;

/** The tile URL for a theme (one style; the dark look comes from a CSS filter on the default tiles). */
export function tileUrlFor(_theme: 'light' | 'dark'): string {
  return MAP_TILE_URL;
}
export const MAP_ATTRIBUTION: string =
  import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Between Islamabad and Rawalpindi: the launch market. */
export const DEFAULT_CENTER: GeoPoint = { lat: 33.66, lng: 73.06 };
export const DEFAULT_ZOOM = 11;

/** The place on openstreetmap.org (free, no account), for anyone who prefers it to Google Maps. */
/**
 * Directions on openstreetmap.org (free, no account, OSRM car routing there). With no start point, the site asks for one.
 */
export const osmDirectionsUrl = (to: GeoPoint, from?: GeoPoint) =>
  `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${from ? `${from.lat},${from.lng}` : ''};${to.lat},${to.lng}`;
export const osmUrl = (p: GeoPoint) => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`;
/**
 * A plain link that opens the Google Maps app or site for turn-by-turn navigation (no API, no key, no billing). Without
 * an origin it starts from the device's own location. Car opens in driving mode; for a motorcycle no mode is set (the
 * link format has no motorcycle mode), so the rider picks one there.
 */
export const directionsUrl = (p: GeoPoint, opts: { origin?: GeoPoint; mode?: 'car' | 'bike' } = {}) => {
  const q = new URLSearchParams({ api: '1', destination: `${p.lat},${p.lng}` });
  if (opts.origin) q.set('origin', `${opts.origin.lat},${opts.origin.lng}`);
  if (opts.mode === 'car') q.set('travelmode', 'driving');
  return `https://www.google.com/maps/dir/?${q.toString().replace(/%2C/g, ',')}`;
};
