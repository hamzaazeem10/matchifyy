/*
 * Road route, distance and travel time from a player to a venue, by car or by motorcycle.
 *
 * Providers (ROUTING_PROVIDER, default auto):
 *   google  Google Routes API (GOOGLE_ROUTES_API_KEY). Car = DRIVE, motorcycle = TWO_WHEELER, which Google lists as
 *           supported in Pakistan. Both are real routes for that vehicle.
 *   osrm    An OSRM server (OSRM_URL, default the free public demo). OSRM's public server routes cars only, so the
 *           motorcycle answer is the car route and time, flagged `approximate` with a note that says so. It is never
 *           presented as a motorcycle route.
 *   auto    google when a key is set, otherwise osrm.
 *   off     the endpoint answers 503; the page still shows the venue, its address and the Google Maps link.
 *
 * Privacy: the start point is rounded to 4 decimals (about 11 m) before it is used, it is never stored or logged, and
 * the destination is always a venue's own pin (looked up by id), so the endpoint can't be used as a free routing relay.
 * Answers are cached for 30 minutes per (start, venue, mode); no traffic data is requested.
 */
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { GROUND_VISIBLE_SQL } from '../bookings/eligibility.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { log } from '../logger.js';
import { limiterStore } from '../rateLimitStore.js';
import { parseId } from '../venues/access.js';

export type TravelMode = 'car' | 'bike';
type Provider = 'google' | 'osrm';
type Point = { lat: number; lng: number };

export interface RouteAnswer {
  mode: TravelMode;
  provider: Provider;
  distanceMeters: number;
  durationSeconds: number;
  /** True when the figures are not from a route for this vehicle (motorcycle via a car-only provider). */
  approximate: boolean;
  /** Plain sentence explaining an approximation, or null. */
  note: string | null;
  /** Live traffic is never requested: times are typical, not current. */
  traffic: false;
  /** The road path as [lat, lng] pairs, thinned to at most MAX_POINTS. */
  path: [number, number][];
  destination: Point;
  attribution: string;
}

const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 1000;
const MAX_POINTS = 400;
const cache = new Map<string, { at: number; value: RouteAnswer }>();

/** For tests. */
export function resetRoutingState(): void {
  cache.clear();
}

export function routingProvider(): Provider | null {
  if (config.ROUTING_PROVIDER === 'off') return null;
  if (config.ROUTING_PROVIDER === 'google') return config.GOOGLE_ROUTES_API_KEY ? 'google' : null;
  if (config.ROUTING_PROVIDER === 'osrm') return 'osrm';
  return config.GOOGLE_ROUTES_API_KEY ? 'google' : 'osrm';
}

const UNAVAILABLE = 'Route and travel times aren’t available right now. The venue’s location and Google Maps directions still work.';

class ProviderError extends Error {
  constructor(message: string, readonly noRoute = false) {
    super(message);
  }
}

async function getJson(url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(config.ROUTING_TIMEOUT_MS) });
  } catch (error) {
    const e = error as Error;
    throw new ProviderError(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : e.message);
  }
  if (!res.ok) throw new ProviderError(`status ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new ProviderError('bad json');
  }
}

/** Google's encoded polyline format (precision 5). */
export function decodePolyline(encoded: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  while (i < encoded.length) {
    for (const axis of [0, 1]) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        if (i >= encoded.length) return out;
        b = encoded.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

function thin(path: [number, number][]): [number, number][] {
  if (path.length <= MAX_POINTS) return path;
  const step = (path.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, k) => path[Math.round(k * step)]!);
}

interface Leg {
  distanceMeters: number;
  durationSeconds: number;
  path: [number, number][];
}

async function googleRoute(from: Point, to: Point, mode: TravelMode): Promise<Leg> {
  const body = {
    origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
    destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
    travelMode: mode === 'bike' ? 'TWO_WHEELER' : 'DRIVE',
    routingPreference: 'TRAFFIC_UNAWARE',
    units: 'METRIC',
    languageCode: 'en',
  };
  const data = (await getJson(`${config.GOOGLE_ROUTES_URL.replace(/\/+$/, '')}/directions/v2:computeRoutes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.GOOGLE_ROUTES_API_KEY,
      'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
    },
    body: JSON.stringify(body),
  })) as { routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[] };
  const r = data.routes?.[0];
  const seconds = r?.duration ? Number(r.duration.replace(/s$/, '')) : NaN;
  if (!r || !Number.isFinite(seconds) || typeof r.distanceMeters !== 'number') throw new ProviderError('no route', true);
  return { distanceMeters: r.distanceMeters, durationSeconds: Math.round(seconds), path: decodePolyline(r.polyline?.encodedPolyline ?? '') };
}

async function osrmRoute(from: Point, to: Point): Promise<Leg> {
  const url = `${config.OSRM_URL.replace(/\/+$/, '')}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`;
  const data = (await getJson(url, { headers: { 'User-Agent': config.geocoderUserAgent } })) as {
    code?: string;
    routes?: { distance?: number; duration?: number; geometry?: { coordinates?: [number, number][] } }[];
  };
  const r = data.routes?.[0];
  if (data.code !== 'Ok' || !r || typeof r.distance !== 'number' || typeof r.duration !== 'number') {
    throw new ProviderError(`no route (${data.code ?? 'unknown'})`, data.code === 'NoRoute' || data.code === 'NoSegment');
  }
  return {
    distanceMeters: Math.round(r.distance),
    durationSeconds: Math.round(r.duration),
    path: (r.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng] as [number, number]),
  };
}

const APPROX_NOTE =
  'Approximate: motorcycle routing isn’t available from the current map provider, so this uses the car route and car travel time.';

async function computeRoute(from: Point, to: Point, mode: TravelMode, provider: Provider): Promise<RouteAnswer> {
  const key = `${provider}|${mode}|${from.lat},${from.lng}|${to.lat},${to.lng}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let value: RouteAnswer;
  if (provider === 'osrm' && mode === 'bike') {
    // Same road route as the car; reuse its cached answer instead of a second request.
    const car = await computeRoute(from, to, 'car', provider);
    value = { ...car, mode: 'bike', approximate: true, note: APPROX_NOTE };
  } else {
    const leg = provider === 'google' ? await googleRoute(from, to, mode) : await osrmRoute(from, to);
    value = {
      mode,
      provider,
      distanceMeters: leg.distanceMeters,
      durationSeconds: leg.durationSeconds,
      approximate: false,
      note: null,
      traffic: false,
      path: thin(leg.path),
      destination: to,
      attribution: provider === 'google' ? 'Route © Google' : 'Route © OSRM, map data © OpenStreetMap contributors',
    };
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

const routeLimiter = rateLimit({
  store: limiterStore('route'),
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many route requests. Wait a few minutes and try again.' });
  },
});

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const query = z
  .object({
    facility: z.string({ error: 'Choose a venue.' }),
    mode: z.enum(['car', 'bike'], { error: 'Mode must be car or bike.' }),
    fromLat: z.coerce.number({ error: 'Starting latitude must be a number.' }).min(-90).max(90),
    fromLng: z.coerce.number({ error: 'Starting longitude must be a number.' }).min(-180).max(180),
  })
  .strict();

export const routeRouter = Router();

/** GET /api/geo/route?facility=&mode=car|bike&fromLat=&fromLng= — open to guests, like the venue page itself. */
routeRouter.get('/', routeLimiter, async (req, res) => {
  const q = query.parse(req.query);
  const id = parseId(q.facility, 'Facility');
  const provider = routingProvider();
  if (!provider) throw new HttpError(503, UNAVAILABLE, { reason: 'routing_off' });

  const { rows } = await pool.query<{ lat: number | null; lng: number | null }>(
    `SELECT g.latitude::float AS lat, g.longitude::float AS lng FROM grounds g WHERE g.ground_id = $1 AND ${GROUND_VISIBLE_SQL}`,
    [id],
  );
  const venue = rows[0];
  if (!venue) throw notFound('Facility not found. It may no longer be available.');
  if (venue.lat === null || venue.lng === null) {
    throw new HttpError(409, 'This venue hasn’t set its map location yet, so a route can’t be worked out. Use its address instead.', { reason: 'no_location' });
  }
  const from = { lat: round4(q.fromLat), lng: round4(q.fromLng) };
  const to = { lat: venue.lat, lng: venue.lng };

  try {
    res.json(await computeRoute(from, to, q.mode, provider));
  } catch (error) {
    if (error instanceof ProviderError && error.noRoute) {
      throw new HttpError(422, 'No road route was found from that starting point. Try another starting point.', { reason: 'no_route' });
    }
    // Never log the start point: only the provider and what went wrong.
    log.warn('[route] provider failed', { provider, mode: q.mode, error: (error as Error).message });
    throw new HttpError(503, UNAVAILABLE, { reason: 'provider_unavailable' });
  }
});
