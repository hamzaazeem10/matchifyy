# Venue location, maps and travel times (web)

What a player sees on a venue page under **Getting there**, before booking: the full address, a map with the venue's
pin, their starting point (when they choose to share or pick one), the road route, its distance, the travel time by
bike (motorcycle) or car, and a **Get directions** button that opens Google Maps.

Code: `matchify-backend/src/geo/routing.ts` (API), `matchify-web/src/components/facility/GettingThere.tsx` (page),
`RouteMap` in `matchify-web/src/components/map/maps.tsx`, `matchify-web/src/services/routeService.ts`.

## `GET /api/geo/route?facility=<id>&mode=car|bike&fromLat=<lat>&fromLng=<lng>`

Open to guests (the venue page is public), rate limited to 60 requests per 10 minutes per client. The destination is
always the venue's own saved pin, looked up by id; only approved, open venues are routed to.

`200`:

```json
{
  "mode": "bike", "provider": "osrm", "distanceMeters": 5234, "durationSeconds": 611,
  "approximate": true,
  "note": "Approximate: motorcycle routing isn’t available from the current map provider, so this uses the car route and car travel time.",
  "traffic": false, "path": [[33.69, 73.05], [33.7215, 73.056]], "destination": { "lat": 33.7215, "lng": 73.056 },
  "attribution": "Route © OSRM, map data © OpenStreetMap contributors"
}
```

| Status | `errors.reason` | When |
|---|---|---|
| 400 | (field errors) | missing or invalid coordinates or mode, extra fields |
| 404 | | no such venue, or not approved and open |
| 409 | `no_location` | the venue has no map pin yet |
| 422 | `no_route` | the provider found no road between the points |
| 429 | | rate limit |
| 503 | `provider_unavailable` / `routing_off` | provider down, timed out or answered badly; or routing switched off |

The page never shows a straight line as a route. When routing fails it keeps the map, the address and Google Maps
directions, and labels any straight-line figure "not the road distance".

## Providers

| `ROUTING_PROVIDER` | Car | Bike (motorcycle) |
|---|---|---|
| `auto` (default) | Google if `GOOGLE_ROUTES_API_KEY` is set, else OSRM | as for the chosen provider |
| `google` | Routes API `DRIVE` | Routes API `TWO_WHEELER` (Google lists Pakistan as supported). Real motorcycle route, not approximate |
| `osrm` | OSRM `driving` (`OSRM_URL`) | The car route and car time, returned with `approximate: true` and a note. Never shown as a motorcycle route |
| `off` | – (503) | – (503) |

No live traffic is requested (`TRAFFIC_UNAWARE`): times are typical and the page says so. Answers are cached for 30
minutes per start point, venue and mode; the web app also keeps answers for the visit, so switching Bike/Car back and
forth sends nothing new.

**Verification status.** The Google and OSRM request and response handling is covered by automated tests with a fake
`fetch`, and the browser journeys use a local stand-in OSRM server (`qa/fake_osrm.cjs`). A live request to Google or
to a real OSRM server was not made from the development container (no Google key was provided and the public OSRM host
is not reachable from it). Before relying on motorcycle times, set `GOOGLE_ROUTES_API_KEY` and check a few known trips.

## Privacy

- Location is asked for only when the player presses **Use my location** (one reading, never watched). Denied,
  unavailable (location or GPS off) and timed-out requests each explain what to do; a listed area or a point clicked on
  the map works instead.
- The browser remembers the starting point on the device only, rounded to about 100 m.
- The API receives the start point rounded to about 11 m, uses it for the one route request, and never stores or logs
  it. A device location is not put in the Google Maps link (Google Maps uses the phone's own position).

## Owners

Owners set the venue's pin when adding or editing a facility (address search, click on the map, or their current
location), with latitude and longitude saved together: half a pin, or a value out of range, is refused by both the form
and the API. Venues without a pin keep working; their page shows the address and a Google Maps search link instead of
route controls.

## Configuration

API (`matchify-backend/.env`): `ROUTING_PROVIDER`, `GOOGLE_ROUTES_API_KEY`, `GOOGLE_ROUTES_URL`, `OSRM_URL`,
`ROUTING_TIMEOUT_MS`. Map tiles (web): `VITE_MAP_TILE_URL`, `VITE_MAP_ATTRIBUTION` (default OpenStreetMap tiles).
No key is hard-coded.
