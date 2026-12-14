/*
 * Road route, distance and travel time from a player to a venue, by car or by motorcycle. OpenStreetMap data only, no
 * API keys and no paid services:
 *
 *   car   OSRM (OSRM_URL), profile "driving".
 *   bike  Valhalla (VALHALLA_URL), costing "motorcycle": a real motorcycle route and time from a motorcycle profile,
 *         never the car route relabelled. If Valhalla isn't configured or doesn't answer, there is no bike estimate.
 *
 * The defaults are the free public servers (OSRM's demo server and FOSSGIS's Valhalla, the one openstreetmap.org uses):
 * fine for development and a demo, not for production traffic. Their usage policies ask for an identifying
 * User-Agent, no heavy use and at most about one request per second, so requests to each server are queued here at one
 * per second and answers are cached. For production, run your own OSRM and Valhalla on the Pakistan extract and point
 * OSRM_URL and VALHALLA_URL at them (see docs/ROUTING_AND_LOCATION.md). An empty URL switches that mode off;
 * ROUTING=off switches both off.
 *
 * Privacy: the start point is rounded to 4 decimals (about 11 m) before it is used, it is never stored or logged, and
 * the destination is always a venue's own pin (looked up by id), so the endpoint can't be used as a free routing relay.
 * No live traffic data is used.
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
type Engine = 'osrm' | 'valhalla';
type Point = { lat: number; lng: number };

export interface RouteAnswer {
  mode: TravelMode;
  /** osrm (car) or valhalla (motorcycle profile). */
  provider: Engine;
  distanceMeters: number;
  durationSeconds: number;
  /** Live traffic is never used: times are typical, not current. */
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
const nextSlot: Record<Engine, number> = { osrm: 0, valhalla: 0 };

/** For tests. */
export function resetRoutingState(): void {
  cache.clear();
  nextSlot.osrm = 0;
  nextSlot.valhalla = 0;
}

const ENGINE: Record<TravelMode, Engine> = { car: 'osrm', bike: 'valhalla' };
const urlOf = (engine: Engine) => (engine === 'osrm' ? config.OSRM_URL : config.VALHALLA_URL).trim().replace(/\/+$/, '');

/** Whether a mode can be routed with the current settings. */
export function modeAvailable(mode: TravelMode): boolean {
  return config.ROUTING === 'on' && urlOf(ENGINE[mode]) !== '';
}

// At most one request per second to each routing server, across all users of this instance (public server policies).
async function waitForSlot(engine: Engine): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot[engine]);
  nextSlot[engine] = at + 1000;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

const UNAVAILABLE: Record<TravelMode, string> = {
  car: 'Car distance and travel time aren’t available right now. The venue’s location and directions still work.',
  bike: 'Motorcycle distance and travel time aren’t available right now, so no bike estimate is shown. The venue’s location and directions still work.',
};

class ProviderError extends Error {
  constructor(message: string, readonly noRoute = false) {
    super(message);
  }
}

async function fetchJson(engine: Engine, url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  await waitForSlot(engine);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': config.geocoderUserAgent, Accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(config.ROUTING_TIMEOUT_MS),
    });
  } catch (error) {
    const e = error as Error;
    throw new ProviderError(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : e.message);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    if (res.ok) throw new ProviderError('bad json');
  }
  return { status: res.status, body };
}

/** Encoded polyline (Google's format, used by OSRM and Valhalla). Valhalla uses 6 decimal places. */
export function decodePolyline(encoded: string, precision = 5): [number, number][] {
  const factor = 10 ** precision;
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
    out.push([lat / factor, lng / factor]);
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

async function osrmCar(from: Point, to: Point): Promise<Leg> {
  const url = `${urlOf('osrm')}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=false&steps=false`;
  const { status, body } = await fetchJson('osrm', url);
  const data = body as { code?: string; routes?: { distance?: number; duration?: number; geometry?: { coordinates?: [number, number][] } }[] } | null;
  const r = data?.routes?.[0];
  if (data?.code === 'NoRoute' || data?.code === 'NoSegment') throw new ProviderError(`no route (${data.code})`, true);
  if (status >= 400 || data?.code !== 'Ok' || !r || typeof r.distance !== 'number' || typeof r.duration !== 'number') {
    throw new ProviderError(`status ${status} (${data?.code ?? 'unknown'})`);
  }
  return {
    distanceMeters: Math.round(r.distance),
    durationSeconds: Math.round(r.duration),
    path: (r.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng] as [number, number]),
  };
}

// Valhalla error codes meaning "no road between these points" rather than "the service failed".
const VALHALLA_NO_ROUTE = new Set([170, 171, 442, 443]);

async function valhallaMotorcycle(from: Point, to: Point): Promise<Leg> {
  const { status, body } = await fetchJson('valhalla', `${urlOf('valhalla')}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      locations: [{ lat: from.lat, lon: from.lng }, { lat: to.lat, lon: to.lng }],
      costing: 'motorcycle',
      units: 'kilometers',
      directions_type: 'none',
    }),
  });
  const data = body as { error_code?: number; trip?: { status?: number; summary?: { length?: number; time?: number }; legs?: { shape?: string }[] } } | null;
  if (data?.error_code !== undefined && VALHALLA_NO_ROUTE.has(data.error_code)) throw new ProviderError(`no route (${data.error_code})`, true);
  const s = data?.trip?.summary;
  if (status >= 400 || data?.trip?.status !== 0 || typeof s?.length !== 'number' || typeof s?.time !== 'number') {
    throw new ProviderError(`status ${status} (${data?.error_code ?? 'unknown'})`);
  }
  return {
    distanceMeters: Math.round(s.length * 1000),
    durationSeconds: Math.round(s.time),
    path: (data!.trip!.legs ?? []).flatMap((l) => decodePolyline(l.shape ?? '', 6)),
  };
}

const ATTRIBUTION: Record<Engine, string> = {
  osrm: 'Route © OSRM, map data © OpenStreetMap contributors',
  valhalla: 'Motorcycle route © Valhalla, map data © OpenStreetMap contributors',
};

async function computeRoute(from: Point, to: Point, mode: TravelMode): Promise<RouteAnswer> {
  const engine = ENGINE[mode];
  const key = `${mode}|${urlOf(engine)}|${from.lat},${from.lng}|${to.lat},${to.lng}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const leg = engine === 'osrm' ? await osrmCar(from, to) : await valhallaMotorcycle(from, to);
  const value: RouteAnswer = {
    mode,
    provider: engine,
    distanceMeters: leg.distanceMeters,
    durationSeconds: leg.durationSeconds,
    traffic: false,
    path: thin(leg.path),
    destination: to,
    attribution: ATTRIBUTION[engine],
  };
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
  if (!modeAvailable(q.mode)) throw new HttpError(503, UNAVAILABLE[q.mode], { reason: 'routing_off' });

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
    res.json(await computeRoute(from, to, q.mode));
  } catch (error) {
    if (error instanceof ProviderError && error.noRoute) {
      throw new HttpError(422, 'No road route was found from that starting point. Try another starting point.', { reason: 'no_route' });
    }
    // Never log the start point: only the engine and what went wrong.
    log.warn('[route] routing server failed', { engine: ENGINE[q.mode], mode: q.mode, error: (error as Error).message });
    throw new HttpError(503, UNAVAILABLE[q.mode], { reason: 'provider_unavailable' });
  }
});
