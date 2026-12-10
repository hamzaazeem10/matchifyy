# Discovered sports facilities: Islamabad and Rawalpindi

Real sports grounds, courts and facilities found on OpenStreetMap, checked against Wikidata. **None of them is a
Matchify venue.** A venue exists only when an owner lists it, an admin approves it, and it has courts and open slots.

| File | What it is |
|---|---|
| `osm-snapshot.json` | What the sources returned (trimmed), with the exact Overpass queries and the time they ran |
| `islamabad-rawalpindi.json` | The dataset: one record per real place, plus every feature left out and why |
| `islamabad-rawalpindi.geojson` | The same places as map points, each marked verified, partially verified or unverified |

Data © OpenStreetMap contributors, under the [Open Database License](https://www.openstreetmap.org/copyright). Show
that attribution wherever the data is displayed. Wikidata content is CC0.

## How it is built

* **City**: from OSM's own boundaries. Islamabad is Islamabad Capital Territory. Rawalpindi is the City, Cantonment and
  Saddar tehsils, not the whole district.
* **One record per place**: a court or track inside a named sports complex, stadium, park, school, college, university
  or club is listed as a court of that place. A point and an outline of the same place are merged when they are within
  250 m with the same name, or within 100 m with a similar name, and the record keeps both sources.
* **Left out, with the reason**: unnamed features (real, but nothing identifies them), private features, closed ones
  (OSM lifecycle tags, or a name saying "closed"), points outside the city, and things that aren't sports facilities
  (a gate, a chess table, a university Wikidata files under "sports venue").
* **Only stated facts**: sports, amenities, phone, website, address, surface and indoor come only from the source's
  tags. Anything unstated is `null` or empty. No prices, ratings, opening hours or availability are recorded.
* **Area**: the OSM address if it has one. Otherwise the nearest OSM locality (sector or neighbourhood) within 1.5 km,
  and the record's notes say so.
* **Verification**:
  * `verified`: a second, independent source (Wikidata) agrees on the name and the place, within 1.5 km.
  * `partially_verified`: a named place on OSM, not yet confirmed elsewhere.
  * `unverified`: the name only describes the place ("Tennis Court"), the stated city contradicts the boundary, or
    mappers flagged it.

## Refreshing

```
npm run facilities:discover              # fetch again (public Overpass and Wikidata; no keys)
npm run facilities:discover -- --offline # rebuild from the saved snapshot
npm run facilities:import                # check the dataset (writes nothing)
npm run facilities:import -- --apply     # import into a LOCAL database that has db/proposals/014 applied
```

The import is idempotent: it is keyed by `osm:<type>/<id>` or `wikidata:Q…`, and a second run changes nothing. It never
touches grounds, courts or slots, and never sets `ground_id`, the link to a registered venue. It refuses non-local
databases. The table it fills is only a proposal (`db/proposals/014_discovered_facilities.sql`) until it is approved.
