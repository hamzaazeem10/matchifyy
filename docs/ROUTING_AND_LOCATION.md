# Venue location, maps and travel times (web)

What a player sees on a venue page under **Getting there**, before booking: the full address, a Leaflet map on
OpenStreetMap tiles with the venue's pin, their starting point (when they choose to share or pick one), the road route,
its distance, the travel time by bike (motorbike) or car, and directions links.

Everything is OpenStreetMap-based. **No Google API, no API key and no billing is needed.**

| Part | What it uses |
|---|---|
| Map and markers | Leaflet, OpenStreetMap tiles (`VITE_MAP_TILE_URL` to change) |
| Address search, reverse lookup | Nominatim, through the API (`GEOCODER_URL`) |
| Car route, distance, time | OSRM, profile `driving` (`OSRM_URL`) |
| Bike (motorbike) route, distance, time | Valhalla, costing `motorcycle` (`VALHALLA_URL`) |
| **Get directions** | openstreetmap.org directions (OSRM car engine there), from the chosen start point |
| "Navigate in the Google Maps app" | A plain link that opens Google Maps for turn-by-turn navigation. No API, no key, nothing billed |

Code: `matchify-backend/src/geo/routing.ts` (API), `matchify-web/src/components/facility/GettingThere.tsx` (page),
`RouteMap` in `matchify-web/src/components/map/maps.tsx`, `matchify-web/src/services/routeService.ts`.

## Bike times are real motorcycle routes, or nothing

A bike answer only ever comes from Valhalla's `motorcycle` costing, which routes for a motorcycle (its own speeds and
road choices). If Valhalla is not configured or does not answer, the page says there is no bike estimate. The car route
is never relabelled as a bike route. Valhalla marks its motorcycle costing as beta; it is still a genuine motorcycle
profile, but check a few trips you know before relying on the times. Valhalla also has a `motor_scooter` costing
(mopeds, top speed 45 km/h, avoids main roads) if that fits riders better.

## `GET /api/geo/route?facility=<id>&mode=car|bike&fromLat=<lat>&fromLng=<lng>`

Open to guests (the venue page is public), rate limited to 60 requests per 10 minutes per client. The destination is
always the venue's own saved pin, looked up by id; only approved, open venues are routed to.

`200`:

```json
{
  "mode": "bike", "provider": "valhalla", "distanceMeters": 4812, "durationSeconds": 540, "traffic": false,
  "path": [[33.69, 73.05], [33.7215, 73.056]], "destination": { "lat": 33.7215, "lng": 73.056 },
  "attribution": "Motorcycle route © Valhalla, map data © OpenStreetMap contributors"
}
```

`provider` is `osrm` for `car` and `valhalla` for `bike`.

| Status | `errors.reason` | When |
|---|---|---|
| 400 | (field errors) | missing or invalid coordinates or mode, extra fields |
| 404 | | no such venue, or not approved and open |
| 409 | `no_location` | the venue has no map pin yet |
| 422 | `no_route` | the engine found no road between the points |
| 429 | | rate limit |
| 503 | `provider_unavailable` / `routing_off` | engine down, timed out or answered badly; or that mode switched off |

The page never shows a straight line as a route. When routing fails it keeps the map, the address and the directions
links, and labels any straight-line figure "not the road distance". No live traffic is used: times are typical and the
page says so. Answers are cached for 30 minutes per start point, venue and mode; the web app also keeps answers for the
visit, so switching Bike/Car back and forth sends nothing new.

## Public servers and production

The defaults point at free public servers so the feature works in development and a demo:

- `OSRM_URL=https://router.project-osrm.org` (OSRM's demo server; car only)
- `VALHALLA_URL=https://valhalla1.openstreetmap.de` (FOSSGIS's Valhalla, the one openstreetmap.org's directions use)

Their policies allow light use only, with no guarantee, ask for an identifying User-Agent (Matchify sends
`Matchify/1.0 (<GEOCODER_CONTACT or APP_URL>)`), credit to OSRM/Valhalla and OpenStreetMap (shown under the figures),
and about one request per second. The API therefore queues requests to each server at one per second and caches
answers. **They are not suitable for production traffic.** For production, host both engines yourself on the Pakistan
extract (Geofabrik `pakistan-latest.osm.pbf`, a few hundred MB) and set the two URLs:

- OSRM with the `car` profile (the `osrm/osrm-backend` image).
- Valhalla (one graph serves car, motorcycle and scooter costings; the `ghcr.io/valhalla/valhalla-scripted` image
  builds and serves from a `.pbf`). Valhalla can also do cars, so one Valhalla server can replace OSRM if preferred.

A country the size of Pakistan fits comfortably on one small VM for both (estimate: 2 vCPU, 4 to 8 GB RAM).

The software is free and open source; the only cost is the server (estimate: roughly US$10 to 40 a month for such a VM,
depending on the host) and refreshing the OpenStreetMap extract now and then. Road coverage is whatever OpenStreetMap has: good in Islamabad,
Rawalpindi, Lahore and Karachi, thinner in small towns and new housing schemes.

**Verification status.** Request and response handling for both engines is covered by automated tests with a fake
`fetch`, and the browser journeys use local stand-in servers (`qa/fake_routing.cjs`). No live request to the public
OSRM or Valhalla servers was made from the development container, whose network does not allow those hosts.

## Privacy

- Location is asked for only when the player presses **Use my location** (one reading, never watched). Denied,
  unavailable (location or GPS off) and timed-out requests each explain what to do; a listed area or a point clicked on
  the map works instead.
- The browser remembers the starting point on the device only, rounded to about 100 m.
- The API receives the start point rounded to about 11 m, uses it for the one route request, and never stores or logs
  it. The OpenStreetMap directions link carries the same rounded point and is sent only if the player follows it; the
  Google Maps link never carries a device position (Google Maps uses the phone's own).

## Owners

Owners set the venue's pin when adding or editing a facility (address search, click on the map, or their current
location), with latitude and longitude saved together: half a pin, or a value out of range, is refused by both the form
and the API. Venues without a pin keep working; their page shows the address and an OpenStreetMap search link instead
of route controls.

## Configuration

API (`matchify-backend/.env`):

| Variable | Default | Meaning |
|---|---|---|
| `ROUTING` | `on` | `off` hides travel times (the map and directions stay) |
| `OSRM_URL` | `https://router.project-osrm.org` | OSRM server for cars; empty = no car times |
| `VALHALLA_URL` | `https://valhalla1.openstreetmap.de` | Valhalla server for motorbikes; empty = no bike times |
| `ROUTING_TIMEOUT_MS` | `6000` | Per request |
| `GEOCODER_CONTACT` | (APP_URL) | Contact put in the User-Agent the public servers ask for |

Web: `VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION` (default OpenStreetMap tiles, which also allow light use only; use a
tile provider or your own tile server for heavy traffic). No key is hard-coded anywhere.
