/*
 * Areas a player can pick as "where I am" for recommendations, when they don't share their device location.
 *
 * Every area is a real OpenStreetMap locality (suburb, neighbourhood, town...) from the saved snapshot the discovered-
 * facilities dataset was built from (data/facilities/osm-snapshot.json), with that locality's own coordinates. Nothing
 * is typed in by hand: a sector OSM doesn't have as a locality (F-9, PWD, Commercial Market at the time of the
 * snapshot) is simply not offered, and the player can share their location instead.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { City } from '../facilities/discovery.js';
import { log } from '../logger.js';

export const SNAPSHOT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'facilities', 'osm-snapshot.json');

export interface Area {
  /** "islamabad-f-7" */
  id: string;
  name: string;
  city: City;
  lat: number;
  lng: number;
  /** OSM's place type: suburb, neighbourhood, town, quarter, village, hamlet. */
  kind: string;
}

/** Shown first in the picker: well-known sectors and towns, each only if the snapshot really has it. */
const FEATURED = [
  'F-6', 'F-7', 'F-8', 'F-10', 'F-11', 'E-9', 'Blue Area', 'G-5', 'G-6', 'G-7', 'G-8', 'G-9/1', 'G-9/2', 'G-9/3', 'G-9/4',
  'G-10', 'G-11', 'G-13', 'H-9', 'I-8 Markaz Ground', 'I-9', 'I-10', 'I-11', 'DHA Phase I', 'DHA Phase II',
  'Bahria Town Phase 1', 'Bahria Town Phase 3', 'Bahria Town Phase 4', 'Bahria Town Phase-8', 'Saddar', 'Satellite Town',
];
const KINDS = new Set(['suburb', 'neighbourhood', 'quarter', 'town', 'village', 'hamlet']);

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

interface SnapshotPlace {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

let cache: { all: Area[]; byId: Map<string, Area>; featured: Area[] } | null = null;

/** Reads the snapshot once. A missing or unreadable file means no areas (the device location still works). */
export function loadAreas(file = SNAPSHOT_FILE): { all: Area[]; byId: Map<string, Area>; featured: Area[] } {
  if (cache && file === SNAPSHOT_FILE) return cache;
  const all: Area[] = [];
  const byId = new Map<string, Area>();
  if (existsSync(file)) {
    try {
      const snapshot = JSON.parse(readFileSync(file, 'utf8')) as { cities?: Record<string, { places?: SnapshotPlace[] }> };
      for (const city of ['Islamabad', 'Rawalpindi'] as const) {
        for (const p of snapshot.cities?.[city]?.places ?? []) {
          const name = (p.tags?.['name:en'] ?? p.tags?.name ?? '').trim();
          const kind = p.tags?.place ?? '';
          const lat = p.lat ?? p.center?.lat;
          const lng = p.lon ?? p.center?.lon;
          if (!name || !KINDS.has(kind) || typeof lat !== 'number' || typeof lng !== 'number') continue;
          const id = `${slug(city)}-${slug(name)}`;
          if (byId.has(id)) continue; // the same locality mapped twice: keep the first
          const area: Area = { id, name, city, lat, lng, kind };
          byId.set(id, area);
          all.push(area);
        }
      }
    } catch (error) {
      log.warn('[areas] could not read the OSM snapshot:', { error: (error as Error).message });
    }
  }
  all.sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const featured = FEATURED.flatMap((n) => all.filter((a) => a.name === n)).filter((a, i, list) => list.indexOf(a) === i);
  const loaded = { all, byId, featured };
  if (file === SNAPSHOT_FILE) cache = loaded;
  return loaded;
}

/** Areas whose name contains every word of `q` (case-insensitive), featured ones first. */
export function searchAreas(q: string | undefined, city: City | undefined, limit = 20): Area[] {
  const { all, featured } = loadAreas();
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const inCity = (a: Area) => !city || a.city === city;
  if (!words.length) return featured.filter(inCity).slice(0, limit);
  const hit = (a: Area) => words.every((w) => a.name.toLowerCase().includes(w));
  const first = featured.filter((a) => inCity(a) && hit(a));
  const rest = all.filter((a) => inCity(a) && hit(a) && !first.includes(a));
  return [...first, ...rest].slice(0, limit);
}

export const areaById = (id: string): Area | undefined => loadAreas().byId.get(id);
