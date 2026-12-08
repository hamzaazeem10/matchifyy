import type { GeoPoint } from '@/types';

/**
 * Map tiles. The default is CARTO's dark basemap (OpenStreetMap data), which matches the app's dark theme and is
 * free for low-traffic use with attribution. For a production launch, set VITE_MAP_TILE_URL to a tile provider you
 * have an account with (for example MapTiler or Stadia Maps) and VITE_MAP_ATTRIBUTION to what they require.
 */
export const MAP_TILE_URL: string = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
export const MAP_ATTRIBUTION: string =
  import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

/** Between Islamabad and Rawalpindi: the launch market. */
export const DEFAULT_CENTER: GeoPoint = { lat: 33.66, lng: 73.06 };
export const DEFAULT_ZOOM = 11;

/** "Open in Google Maps" for directions from wherever the player is. */
export const directionsUrl = (p: GeoPoint) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
