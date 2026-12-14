import { api, isLive } from './api';
import type { GeoPoint } from '@/types';

export type TravelMode = 'bike' | 'car';

/**
 * A road route from the player to a venue, as the API sends it (matchify-backend/src/geo/routing.ts): OSRM for cars,
 * Valhalla's motorcycle profile for bikes. A bike answer is always a motorcycle route, never the car route.
 */
export interface RouteInfo {
  mode: TravelMode;
  provider: 'osrm' | 'valhalla';
  distanceMeters: number;
  durationSeconds: number;
  traffic: false;
  path: [number, number][];
  destination: GeoPoint;
  attribution: string;
}

// Answers already fetched this visit: switching Bike/Car back and forth sends nothing new.
const cache = new Map<string, RouteInfo>();
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export const routeService = {
  /** Routing needs the live server; demo mode has none, so the page shows the map and a straight-line distance. */
  available: () => isLive('venues'),

  async route(facilityId: string, from: GeoPoint, mode: TravelMode): Promise<RouteInfo> {
    const fromLat = round4(from.lat);
    const fromLng = round4(from.lng);
    const key = `${facilityId}|${mode}|${fromLat},${fromLng}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const info = await api.get<RouteInfo>('/geo/route', { params: { facility: facilityId, mode, fromLat, fromLng } });
    cache.set(key, info);
    return info;
  },

  /** For tests. */
  clearCache() {
    cache.clear();
  },
};

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
