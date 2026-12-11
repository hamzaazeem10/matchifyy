/*
 * Address search and reverse geocoding through OpenStreetMap's free Nominatim service (the same open data the maps
 * use). Proxied by the API instead of called from the browser so that its usage policy is followed in one place:
 *   - an identifying User-Agent, and at most ONE request per second (requests queue here);
 *   - results cached (24 h), so the same search never hits the service twice;
 *   - no autocomplete: the app searches when the user presses Search, never on every keystroke;
 *   - attribution "© OpenStreetMap contributors" is shown under every result list in the web app.
 * Signed-in users only, and rate limited per user, so nobody can use Matchify as a free geocoding relay.
 * GEOCODER_URL can point at a self-hosted Nominatim (or another compatible service) without code changes.
 */
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { log } from '../logger.js';
import { limiterStore } from '../rateLimitStore.js';

export interface GeoResult {
  label: string;
  lat: number;
  lng: number;
  /** Neighbourhood or sector, when known (e.g. "F-7"). */
  area: string | null;
  city: string | null;
}

interface NominatimPlace {
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string>;
}

const CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; value: unknown }>();

/** For tests: forget cached answers and the queue's clock. */
export function resetGeoState(): void {
  cache.clear();
  nextSlot = 0;
}

// At most one request per second to the service, across all users of this instance.
let nextSlot = 0;
async function waitForSlot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + 1000;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await load();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function nominatim(path: string, params: Record<string, string>): Promise<unknown> {
  await waitForSlot();
  const url = `${config.GEOCODER_URL.replace(/\/+$/, '')}/${path}?${new URLSearchParams({ format: 'jsonv2', addressdetails: '1', ...params })}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': config.geocoderUserAgent, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    return await res.json();
  } catch (error) {
    log.warn('[geo] address lookup failed', { path, error: (error as Error).message });
    throw new HttpError(503, 'Address search isn’t available right now. You can still place the pin on the map.');
  }
}

function toResult(p: NominatimPlace): GeoResult | null {
  const lat = Number(p.lat);
  const lng = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !p.display_name) return null;
  const a = p.address ?? {};
  return {
    label: p.display_name,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    area: a.suburb ?? a.neighbourhood ?? a.quarter ?? a.city_district ?? null,
    city: a.city ?? a.town ?? a.village ?? a.county ?? null,
  };
}

const geoLimiter = rateLimit({
  store: limiterStore('geo'),
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  keyGenerator: (req) => `user:${req.auth?.userId ?? 'anonymous'}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many address searches. Wait a few minutes, or place the pin on the map.' });
  },
});

export const geoRouter = Router();
geoRouter.use(requireAuth, geoLimiter);

/** GET /api/geo/search?q= — up to 5 places matching the text, in the configured country (Pakistan by default). */
geoRouter.get('/search', async (req, res) => {
  const { q } = z.object({ q: z.string({ error: 'Type an address to search for.' }).trim().min(3, 'Type at least 3 characters.').max(200) }).parse(req.query);
  const key = `s:${q.toLowerCase()}`;
  const places = await cached(key, async () => {
    const raw = (await nominatim('search', { q, limit: '5', ...(config.GEOCODER_COUNTRY ? { countrycodes: config.GEOCODER_COUNTRY } : {}) })) as NominatimPlace[];
    return (Array.isArray(raw) ? raw : []).map(toResult).filter((r): r is GeoResult => r !== null);
  });
  res.json({ results: places, attribution: '© OpenStreetMap contributors' });
});

/** GET /api/geo/reverse?lat=&lng= — the address at a point (e.g. where the owner dropped the pin). */
geoRouter.get('/reverse', async (req, res) => {
  const q = z
    .object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) })
    .parse(req.query);
  // ~11 m grid: nearby pins share a cached answer.
  const key = `r:${q.lat.toFixed(4)},${q.lng.toFixed(4)}`;
  const place = await cached(key, async () => toResult((await nominatim('reverse', { lat: String(q.lat), lon: String(q.lng), zoom: '18' })) as NominatimPlace));
  res.json({ result: place, attribution: '© OpenStreetMap contributors' });
});
