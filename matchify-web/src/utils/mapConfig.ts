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

/** "Open in Google Maps" for directions from wherever the player is. */
/** The place on openstreetmap.org (free, no account), for anyone who prefers it to Google Maps. */
export const osmUrl = (p: GeoPoint) => `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`;
export const directionsUrl = (p: GeoPoint) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
