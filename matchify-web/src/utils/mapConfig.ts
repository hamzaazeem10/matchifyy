import type { GeoPoint } from '@/types';

/**
 * Map tiles. The defaults are CARTO's basemaps (OpenStreetMap data): Voyager in the light theme, Dark Matter in the
 * dark one; free for low-traffic use with attribution. For a production launch, set VITE_MAP_TILE_URL (one style for
 * both themes) to a tile provider you have an account with and VITE_MAP_ATTRIBUTION to what they require.
 */
export const MAP_TILE_URL: string = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const LIGHT_TILE_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

/** The tile URL for a theme (a configured VITE_MAP_TILE_URL is used for both). */
export function tileUrlFor(theme: 'light' | 'dark'): string {
  if (import.meta.env.VITE_MAP_TILE_URL) return MAP_TILE_URL;
  return theme === 'dark' ? MAP_TILE_URL : LIGHT_TILE_URL;
}
export const MAP_ATTRIBUTION: string =
  import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

/** Between Islamabad and Rawalpindi: the launch market. */
export const DEFAULT_CENTER: GeoPoint = { lat: 33.66, lng: 73.06 };
export const DEFAULT_ZOOM = 11;

/** "Open in Google Maps" for directions from wherever the player is. */
export const directionsUrl = (p: GeoPoint) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
