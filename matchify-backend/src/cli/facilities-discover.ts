/**
 * Discovers real sports facilities in Islamabad and Rawalpindi from OpenStreetMap (public Overpass API) and Wikidata,
 * and writes the dataset. No Google services; no API keys; no database.
 *
 *   npm run facilities:discover              fetch now, save the snapshot, build the dataset
 *   npm run facilities:discover -- --offline rebuild the dataset from the saved snapshot (no network)
 *
 * Files (data/facilities/): osm-snapshot.json (what the sources said, trimmed), islamabad-rawalpindi.json (the
 * dataset), islamabad-rawalpindi.geojson (map points). OSM data is ODbL: keep the attribution with it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDataset, CITIES, contains, pointOf, toGeoJson, type City, type OsmElement, type Snapshot, type WikidataItem } from '../facilities/discovery.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'facilities');
const SNAPSHOT = join(DIR, 'osm-snapshot.json');
const UA = 'matchify-facility-discovery/1.0 (university project; https://www.openstreetmap.org/copyright)';

/** OSM administrative boundaries: Islamabad Capital Territory; Rawalpindi's City, Cantonment and Saddar tehsils. */
export const CITY_AREAS: Record<City, number[]> = { Islamabad: [358002], Rawalpindi: [21187806, 8295062, 8160842] };
const areaSet = (ids: number[]) => `(${ids.map((i) => `area(id:${3600000000 + i});`).join('')})->.a;`;

export const QUERIES = {
  features: (ids: number[]) => `[out:json][timeout:180];${areaSet(ids)}
(
  nwr["leisure"~"^(pitch|sports_centre|stadium|track|sports_hall|fitness_centre|swimming_pool|ice_rink|golf_course)$"](area.a);
  nwr["building"="sports_hall"](area.a);
  nwr["club"="sport"](area.a);
  nwr["sport"][!"leisure"](area.a);
);
out center tags;`,
  // Named places with an outline that can hold courts.
  parents: (ids: number[]) => `[out:json][timeout:180];${areaSet(ids)}
(
  wr["name"]["leisure"~"^(sports_centre|stadium|park|recreation_ground|golf_course)$"](area.a);
  wr["name"]["amenity"~"^(school|college|university)$"](area.a);
  wr["name"]["landuse"="recreation_ground"](area.a);
  wr["name"]["club"="sport"](area.a);
);
out geom;`,
  places: (ids: number[]) => `[out:json][timeout:120];${areaSet(ids)}
node["place"~"^(suburb|quarter|neighbourhood|village|town|hamlet)$"]["name"](area.a);
out body;`,
  boundaries: `[out:json][timeout:180];relation(id:${[...CITY_AREAS.Islamabad, ...CITY_AREAS.Rawalpindi].join(',')});out geom;`,
};

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function overpass(query: string): Promise<OsmElement[]> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length]!;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(240_000) });
      const text = await r.text();
      if (r.ok && text.startsWith('{')) {
        const json = JSON.parse(text) as { elements: OsmElement[]; remark?: string };
        if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
        return json.elements;
      }
      console.warn(`  ${url}: HTTP ${r.status}; trying again`);
    } catch (error) {
      console.warn(`  ${url}: ${(error as Error).message}; trying again`);
    }
    await sleep(5000 * (attempt + 1));
  }
  throw new Error('No Overpass server answered. Try again later.');
}

async function wikidataEntities(qids: string[]): Promise<Record<string, WikidataItem>> {
  const out: Record<string, WikidataItem> = {};
  for (let i = 0; i < qids.length; i += 50) {
    const ids = qids.slice(i, i + 50).join('|');
    const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids}&props=labels|claims&languages=en&format=json`, { headers: { 'User-Agent': UA } });
    const json = (await r.json()) as { entities: Record<string, { labels?: { en?: { value: string } }; claims?: Record<string, { mainsnak: { datavalue?: { value: { latitude?: number; longitude?: number } } } }[]> }> };
    for (const [qid, e] of Object.entries(json.entities ?? {})) {
      const c = e.claims?.P625?.[0]?.mainsnak.datavalue?.value;
      out[qid] = { qid, label: e.labels?.en?.value ?? qid, coord: c?.latitude !== undefined && c.longitude !== undefined ? { lat: c.latitude, lon: c.longitude } : null };
    }
    await sleep(1000);
  }
  return out;
}

/** Sports venues Wikidata places within 40 km of the two cities (instances of "sports venue" or its subclasses). */
async function wikidataNearby(): Promise<WikidataItem[]> {
  const sparql = `SELECT ?item ?itemLabel ?coord (GROUP_CONCAT(DISTINCT ?kindLabel; separator="|") AS ?kinds) (SAMPLE(?osmRel) AS ?rel) (SAMPLE(?osmWay) AS ?way) WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?coord. bd:serviceParam wikibase:center "Point(73.06 33.66)"^^geo:wktLiteral. bd:serviceParam wikibase:radius "40". }
  ?item wdt:P31 ?kind. ?kind wdt:P279* wd:Q1076486.
  OPTIONAL { ?item wdt:P402 ?osmRel. } OPTIONAL { ?item wdt:P10689 ?osmWay. }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". ?item rdfs:label ?itemLabel. ?kind rdfs:label ?kindLabel. }
} GROUP BY ?item ?itemLabel ?coord`;
  const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, { headers: { 'User-Agent': UA, Accept: 'application/sparql-results+json' } });
  if (!r.ok) throw new Error(`Wikidata query: HTTP ${r.status}`);
  const json = (await r.json()) as { results: { bindings: Record<string, { value: string }>[] } };
  return json.results.bindings.map((b) => {
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord!.value);
    const qid = b.item!.value.split('/').pop()!;
    return {
      qid,
      label: b.itemLabel?.value ?? qid,
      coord: m ? { lat: Number(m[2]), lon: Number(m[1]) } : null,
      kinds: (b.kinds?.value ?? '').split('|').filter(Boolean),
      osm: b.rel ? `relation/${b.rel.value}` : b.way ? `way/${b.way.value}` : null,
    };
  });
}

async function fetchSnapshot(): Promise<Snapshot> {
  const queries: Record<string, string> = {};
  const cities = {} as Snapshot['cities'];
  for (const city of CITIES) {
    const ids = CITY_AREAS[city];
    console.info(`${city}: sports features…`);
    const features = await overpass((queries[`${city}:features`] = QUERIES.features(ids)));
    await sleep(3000);
    console.info(`${city}: named places that can hold courts…`);
    const parents = await overpass((queries[`${city}:parents`] = QUERIES.parents(ids)));
    await sleep(3000);
    console.info(`${city}: localities…`);
    const places = await overpass((queries[`${city}:places`] = QUERIES.places(ids)));
    await sleep(3000);
    // Keep only the outlines that hold a feature (parks and schools without courts don't matter here).
    const points = features.map(pointOf).filter((p): p is NonNullable<typeof p> => Boolean(p));
    const holders = parents.filter((p) => features.some((f) => f.type === p.type && f.id === p.id) || points.some((pt) => contains(p, pt)));
    cities[city] = { features, parents: holders, places: places.map((p) => ({ type: p.type, id: p.id, lat: p.lat, lon: p.lon, tags: { name: p.tags?.name ?? '', ...(p.tags?.['name:en'] ? { 'name:en': p.tags['name:en'] } : {}), place: p.tags?.place ?? '' } })) };
    console.info(`  ${features.length} features, ${holders.length} holders with features inside, ${places.length} localities`);
  }

  console.info('Wikidata: entities linked from OSM…');
  const qids = [...new Set(CITIES.flatMap((c) => [...cities[c].features, ...cities[c].parents]).map((e) => e.tags?.wikidata).filter((q): q is string => Boolean(q && /^Q\d+$/.test(q))))];
  const wikidataLinked = await wikidataEntities(qids);
  console.info(`  ${Object.keys(wikidataLinked).length} of ${qids.length}`);

  console.info('Wikidata: sports venues near the two cities…');
  const nearby = await wikidataNearby();
  console.info(`  ${nearby.length}; placing each in a city by the OSM boundaries…`);
  const boundaries = await overpass((queries.boundaries = QUERIES.boundaries));
  const cityOf = (p: { lat: number; lon: number }): City | null =>
    (CITIES.find((c) => boundaries.filter((b) => CITY_AREAS[c].includes(b.id)).some((b) => contains(b, p))) ?? null);
  const wikidataNearbyPlaced = nearby.map((w) => ({ ...w, city: w.coord ? cityOf(w.coord) : null }));

  return { fetchedAt: new Date().toISOString(), queries, cities, wikidataLinked, wikidataNearby: wikidataNearbyPlaced };
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  const offline = process.argv.includes('--offline');
  const snapshot: Snapshot = offline ? JSON.parse(readFileSync(SNAPSHOT, 'utf8')) : await fetchSnapshot();
  if (!offline) writeFileSync(SNAPSHOT, `${JSON.stringify(snapshot)}\n`);
  const dataset = buildDataset(snapshot);
  writeFileSync(join(DIR, 'islamabad-rawalpindi.json'), `${JSON.stringify(dataset, null, 2)}\n`);
  writeFileSync(join(DIR, 'islamabad-rawalpindi.geojson'), `${JSON.stringify(toGeoJson(dataset))}\n`);
  const by = (f: (x: (typeof dataset.facilities)[number]) => string) => dataset.facilities.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});
  console.info(`\n${dataset.facilities.length} facilities: ${JSON.stringify(by((f) => f.city))}, ${JSON.stringify(by((f) => f.verification))}`);
  console.info(`${dataset.excluded.length} left out: ${JSON.stringify(dataset.excluded.reduce<Record<string, number>>((m, x) => ((m[x.reason] = (m[x.reason] ?? 0) + 1), m), {}))}`);
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
