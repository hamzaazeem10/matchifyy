import { api, isLive, mockDelay } from './api';
import { LOCATION_PRESETS } from '@/data/locations';

/** A place found by address search (OpenStreetMap Nominatim, through the API: see matchify-backend/src/geo). */
export interface GeoResult {
  label: string;
  lat: number;
  lng: number;
  area: string | null;
  city: string | null;
}

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

// Demo mode has no API: search the launch-area presets instead, so the feature can still be tried.
const demoSearch = (q: string): GeoResult[] =>
  LOCATION_PRESETS.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase())).map((p) => ({
    label: `${p.label}, Pakistan`,
    lat: p.lat,
    lng: p.lng,
    area: p.label.split(',')[0]!.trim(),
    city: p.label.split(',')[1]?.trim() ?? null,
  }));

export const geoService = {
  /** Up to 5 places for an address, searched when the user asks (never per keystroke: the service's policy). */
  async search(q: string): Promise<GeoResult[]> {
    if (!isLive('venues')) return mockDelay(demoSearch(q), 300);
    return (await api.get<{ results: GeoResult[] }>('/geo/search', { params: { q } })).results;
  },

  /** The address at a point, e.g. where an owner dropped the pin. Null when nothing is known there. */
  async reverse(lat: number, lng: number): Promise<GeoResult | null> {
    if (!isLive('venues')) return mockDelay(null, 200);
    return (await api.get<{ result: GeoResult | null }>('/geo/reverse', { params: { lat, lng } })).result;
  },
};
