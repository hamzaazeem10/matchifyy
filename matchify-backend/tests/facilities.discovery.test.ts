// Discovered sports facilities (Islamabad & Rawalpindi data phase): the rules that turn OpenStreetMap and Wikidata
// records into one clean list, on a small made-up snapshot (test names only), and the invariants of the real dataset
// in data/facilities/. No network, no database.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  amenitiesOf, buildDataset, isGenericName, nameSimilarity, sportsOf, toGeoJson, validCoordinate,
  type Dataset, type OsmElement, type Snapshot,
} from '../src/facilities/discovery.js';
import { isLocalDatabase, problemsOf } from '../src/facilities/importer.js';

const square = (lat: number, lon: number, d = 0.002) => [
  { lat: lat - d, lon: lon - d }, { lat: lat - d, lon: lon + d }, { lat: lat + d, lon: lon + d }, { lat: lat + d, lon: lon - d }, { lat: lat - d, lon: lon - d },
];
const node = (id: number, lat: number, lon: number, tags: Record<string, string>): OsmElement => ({ type: 'node', id, lat, lon, tags });

const ALPHA: OsmElement = { type: 'way', id: 1, center: { lat: 33.7, lon: 73.05 }, geometry: square(33.7, 73.05), tags: { leisure: 'sports_centre', name: 'Alpha Test Sports Complex', sport: 'badminton;basketball', lit: 'yes', toilets: 'yes', wheelchair: 'yes', phone: '+92 51 0000000', website: 'https://alpha.example' } };
const PARK: OsmElement = { type: 'way', id: 20, center: { lat: 33.65, lon: 73.0 }, geometry: square(33.65, 73.0), tags: { leisure: 'park', name: 'Test Lake Park' } };

function snapshot(): Snapshot {
  return {
    fetchedAt: '2026-12-11T08:00:00.000Z',
    queries: {},
    cities: {
      Islamabad: {
        features: [
          ALPHA,
          node(2, 33.7001, 73.0501, { leisure: 'pitch', sport: 'tennis', surface: 'hard', lit: 'yes' }), // a court inside Alpha
          node(3, 33.7003, 73.0502, { leisure: 'sports_centre', name: 'Alpha Test Sports Complex' }), // the same place as a point
          node(4, 33.7205, 73.0705, { leisure: 'pitch', sport: 'soccer', name: 'Beta Test Football Ground' }),
          node(5, 33.71, 73.09, { leisure: 'pitch', sport: 'cricket' }), // unnamed, on its own
          node(6, 33.68, 73.02, { leisure: 'pitch', sport: 'cricket', name: 'Cricket Ground' }), // a description, not a name
          node(7, 33.69, 73.03, { leisure: 'swimming_pool', access: 'private' }),
          node(8, 33.69, 73.04, { leisure: 'sports_centre', name: 'Gamma Test Club (closed)' }),
          node(9, 24.86, 67.0, { leisure: 'stadium', name: 'Far Away Test Stadium' }), // Karachi, not Islamabad
          node(10, 33.66, 73.08, { leisure: 'sports_centre', name: 'Delta Test Arena', 'addr:city': 'Rawalpindi' }),
          node(11, 33.62, 73.1, { leisure: 'sports_centre', name: 'Kappa Test Karting', sport: 'karting;female_seprate_timimg' }),
          node(12, 33.6505, 73.0005, { leisure: 'pitch', sport: 'chess', name: 'Test Chess Corner' }),
          node(13, 33.73, 73.11, { leisure: 'stadium', name: 'Zeta Test Stadium', wikidata: 'Q100', sport: 'cricket' }),
          node(14, 33.6501, 73.0001, { leisure: 'pitch', sport: 'basketball' }), // unnamed, inside the park: a court of it
          node(15, 33.74, 73.12, { leisure: 'sports_centre', name: 'Test Futsal Hub', sport: 'futsal', 'disused:leisure': 'sports_centre' }),
        ],
        parents: [ALPHA, PARK],
        places: [node(100, 33.721, 73.0705, { place: 'suburb', name: 'F-7' }), node(101, 33.6, 72.9, { place: 'suburb', name: 'Far Sector' })],
      },
      Rawalpindi: {
        features: [node(30, 33.6, 73.05, { leisure: 'pitch', sport: 'cricket', name: 'Omega Test Cricket Club', 'addr:suburb': 'Saddar' })],
        parents: [],
        places: [],
      },
    },
    wikidataLinked: { Q100: { qid: 'Q100', label: 'Zeta Test Stadium', coord: { lat: 33.7305, lon: 73.1101 } } },
    wikidataNearby: [
      { qid: 'Q200', label: 'Theta Test Cricket Stadium', coord: { lat: 33.67, lon: 73.04 }, kinds: ['cricket ground'], osm: null, city: 'Islamabad' },
      { qid: 'Q300', label: 'Some Test University', coord: { lat: 33.68, lon: 73.05 }, kinds: ['university'], osm: null, city: 'Islamabad' },
      { qid: 'Q400', label: 'Alpha Test Sports Complex', coord: { lat: 33.7002, lon: 73.0502 }, kinds: ['sports venue'], osm: null, city: 'Islamabad' },
      { qid: 'Q500', label: 'Out Of Town Test Ground', coord: { lat: 33.9, lon: 73.4 }, kinds: ['stadium'], osm: null, city: null },
    ],
  };
}

const built = () => buildDataset(snapshot(), '2026-12-11T09:00:00.000Z');
const byKey = (d: Dataset, key: string) => d.facilities.find((f) => f.key === key);
const excludedAs = (d: Dataset, key: string) => d.excluded.find((x) => x.key === key)?.reason;

describe('one record per real place', () => {
  it('merges the same place recorded twice (a point and an outline), keeping both sources', () => {
    const d = built();
    const alpha = byKey(d, 'osm:way/1')!;
    expect(alpha.mergedKeys).toContain('osm:node/3');
    expect(excludedAs(d, 'osm:node/3')).toBe('duplicate');
    expect(d.facilities.filter((f) => f.name === 'Alpha Test Sports Complex')).toHaveLength(1);
  });

  it('a court inside a sports complex or park is a court of it, not a venue of its own', () => {
    const d = built();
    expect(byKey(d, 'osm:way/1')!.courts.map((c) => [c.key, c.sports, c.surface, c.floodlit])).toEqual([['osm:node/2', ['Tennis'], 'hard', true]]);
    expect(byKey(d, 'osm:node/2')).toBeUndefined();
    const park = byKey(d, 'osm:way/20')!; // a park counts only because of the court inside it
    expect(park.facilityType).toBe('park with sports facilities');
    expect(park.sports).toEqual(['Basketball']);
  });

  it('does not merge different places, or two descriptions that merely share "cricket ground"', () => {
    expect(nameSimilarity('Cricket Ground', 'Shalimar Cricket Ground')).toBe(0);
    expect(nameSimilarity('Alpha Sports Complex', 'Alpha Sports Complex')).toBe(1);
    expect(nameSimilarity('KRL Stadium', 'KRL Cricket Ground')).toBeGreaterThanOrEqual(0.5);
    expect(nameSimilarity('Murghzar Cricket Ground', 'Marghzar Cricket Ground')).toBe(1); // one letter apart in a long word
    expect(nameSimilarity('Kotli Ground', 'Katli Ground')).toBe(0); // short words must match exactly
    expect(isGenericName('Tennis Court 2')).toBe(true);
    expect(isGenericName('Jinnah Stadium')).toBe(false);
  });
});

describe('only real, usable, open places', () => {
  it('leaves out unnamed, private, closed and out-of-city features, each with its reason', () => {
    const d = built();
    expect(excludedAs(d, 'osm:node/5')).toBe('unnamed');
    expect(excludedAs(d, 'osm:node/7')).toBe('private');
    expect(excludedAs(d, 'osm:node/8')).toBe('closed');
    expect(excludedAs(d, 'osm:node/15')).toBe('closed'); // tagged disused:
    expect(excludedAs(d, 'osm:node/9')).toBe('outside-city');
    expect(excludedAs(d, 'osm:node/12')).toBe('not-a-sports-facility'); // a chess table
    expect(excludedAs(d, 'wikidata:Q300')).toBe('not-a-sports-facility'); // a university Wikidata files under "sports venue"
    expect(byKey(d, 'wikidata:Q500')).toBeUndefined(); // outside both cities' boundaries
  });

  it('checks coordinates: real numbers, on Earth, inside the city', () => {
    expect(validCoordinate(33.7, 73.05, 'Islamabad')).toEqual({ lat: 33.7, lon: 73.05 });
    expect(validCoordinate(33.12345678, 73.05, 'Islamabad')).toBeNull(); // south of Islamabad
    expect(validCoordinate(Number.NaN, 73.05, 'Islamabad')).toBeNull();
    expect(validCoordinate(133.7, 73.05, 'Islamabad')).toBeNull();
    expect(validCoordinate('33.7', 73.05, 'Islamabad')).toBeNull();
    expect(validCoordinate(24.86, 67.0, 'Rawalpindi')).toBeNull(); // Karachi
    expect(validCoordinate(33.6012345, 73.0512345, 'Rawalpindi')).toEqual({ lat: 33.601235, lon: 73.051235 }); // as stored (6 places)
  });

  it('a stated city that contradicts the boundary makes the record unverified, with the reason', () => {
    const delta = byKey(built(), 'osm:node/10')!;
    expect(delta.city).toBe('Islamabad');
    expect(delta.verification).toBe('unverified');
    expect(delta.verificationNotes.join(' ')).toMatch(/addr:city says "Rawalpindi"/);
  });
});

describe('only what a source says', () => {
  it('missing facts stay null: no invented phone, address, area, surface or indoor', () => {
    const beta = byKey(built(), 'osm:node/4')!;
    expect(beta).toMatchObject({ phone: null, website: null, address: null, indoor: null, surface: null, access: null, amenities: [] });
    expect(beta).not.toHaveProperty('price');
    expect(beta).not.toHaveProperty('rating');
    expect(beta.area).toBe('F-7'); // the nearest OSM locality, and it says so
    expect(beta.areaSource).toBe('nearest-osm-place');
    expect(beta.verificationNotes.join(' ')).toMatch(/nearest OSM locality \(\d+ m away\)/);
    expect(byKey(built(), 'osm:node/30')).toMatchObject({ city: 'Rawalpindi', area: 'Saddar', areaSource: 'osm-address' });
  });

  it('sports: football is not futsal; other sports keep their category; tags no category covers are kept as written', () => {
    expect(sportsOf({ sport: 'soccer' })).toEqual({ sports: ['Football'], unrecognised: [] });
    expect(byKey(built(), 'osm:node/4')!.matchifySports).toEqual([]); // Matchify books futsal, not football
    expect(sportsOf({ sport: 'futsal;cricket' }).sports).toEqual(['Cricket', 'Futsal']);
    const kappa = byKey(built(), 'osm:node/11')!;
    expect(kappa.sports).toEqual(['Karting']);
    expect(kappa.matchifySports).toEqual([]);
    expect(kappa.unrecognisedSportTags).toEqual(['female_seprate_timimg']);
    expect(byKey(built(), 'osm:way/1')!.matchifySports).toEqual(['sport_badminton', 'sport_basketball']);
  });

  it('amenities only from the fixed list, only when tagged; unknown tags are ignored', () => {
    expect(amenitiesOf({ lit: 'yes', toilets: 'yes', wheelchair: 'yes', sauna: 'yes' })).toEqual(['Floodlights', 'Washrooms']);
    expect(amenitiesOf({ lit: 'no' })).toEqual([]);
    expect(byKey(built(), 'osm:way/1')!.amenities).toEqual(['Floodlights', 'Washrooms']);
  });
});

describe('sources and confidence', () => {
  it('every record keeps its sources: link, licence and date', () => {
    const alpha = byKey(built(), 'osm:way/1')!;
    expect(alpha.sources).toEqual([
      { source: 'OpenStreetMap', id: 'way/1', url: 'https://www.openstreetmap.org/way/1', retrievedOn: '2026-12-11', licence: 'ODbL 1.0, © OpenStreetMap contributors' },
      { source: 'OpenStreetMap', id: 'node/3', url: 'https://www.openstreetmap.org/node/3', retrievedOn: '2026-12-11', licence: 'ODbL 1.0, © OpenStreetMap contributors' },
      { source: 'Wikidata', id: 'Q400', url: 'https://www.wikidata.org/wiki/Q400', retrievedOn: '2026-12-11', licence: 'CC0 1.0 (Wikidata)' },
    ]);
    expect(built().attribution).toMatch(/OpenStreetMap contributors.*ODbL/);
  });

  it('verified only when a second source agrees on name and place; generic names never are', () => {
    const d = built();
    expect(byKey(d, 'osm:way/1')!.verification).toBe('verified'); // Wikidata found it independently
    expect(byKey(d, 'osm:node/13')!.verification).toBe('verified'); // OSM links Wikidata, which agrees
    expect(byKey(d, 'osm:node/4')!.verification).toBe('partially_verified'); // OSM only
    expect(byKey(d, 'osm:node/6')!.verification).toBe('unverified'); // "Cricket Ground"
    const theta = byKey(d, 'wikidata:Q200')!; // only in Wikidata: kept, sports unknown
    expect(theta).toMatchObject({ verification: 'partially_verified', sports: [], phone: null });
  });

  it('map points distinguish verified, partly verified and unverified discoveries', () => {
    const g = toGeoJson(built());
    const kinds = Object.fromEntries(g.features.map((f) => [f.id, f.properties.kind]));
    expect(kinds['osm:way/1']).toBe('discovered-verified');
    expect(kinds['osm:node/4']).toBe('discovered-partially-verified');
    expect(kinds['osm:node/6']).toBe('discovered-unverified');
    expect(g.features.find((f) => f.id === 'osm:node/4')!.geometry.coordinates).toEqual([73.0705, 33.7205]); // [lon, lat]
  });

  it('the importer rejects records that are wrong or carry venue-only facts', () => {
    const beta = byKey(built(), 'osm:node/4')!;
    expect(problemsOf(beta)).toEqual([]);
    expect(problemsOf({ ...beta, latitude: 31.5 })).toEqual([expect.stringMatching(/not a valid point in Islamabad/)]);
    expect(problemsOf({ ...beta, city: 'Lahore' as never })).toEqual([expect.stringMatching(/not Islamabad or Rawalpindi/)]);
    expect(problemsOf({ ...beta, amenities: ['Sauna' as never] })).toEqual(['unknown amenity "Sauna"']);
    expect(problemsOf({ ...beta, sources: [] })).toEqual([expect.stringMatching(/no source/)]);
    expect(problemsOf({ ...beta, ...{ pricePerHour: 2500 } })).toEqual(['must not carry "pricePerHour"']);
    expect(isLocalDatabase('postgresql://u:p@localhost:5432/x')).toBe(true);
    expect(isLocalDatabase('postgresql://u:p@db.abcdefgh.supabase.co:5432/postgres')).toBe(false);
    expect(isLocalDatabase('not a url')).toBe(false);
  });
});

describe('the real dataset (data/facilities/)', () => {
  const dir = join(import.meta.dirname, '..', 'data', 'facilities');
  const dataset = JSON.parse(readFileSync(join(dir, 'islamabad-rawalpindi.json'), 'utf8')) as Dataset;
  const saved = JSON.parse(readFileSync(join(dir, 'osm-snapshot.json'), 'utf8')) as Snapshot;

  it('is exactly what the saved snapshot builds (reproducible, nothing edited by hand)', () => {
    const rebuilt = buildDataset(saved, dataset.generatedAt);
    expect(rebuilt).toEqual(dataset);
  });

  it('every record is importable, has a source, a real point in its city, and no venue-only facts', () => {
    expect(dataset.facilities.length).toBeGreaterThan(0);
    for (const f of dataset.facilities) expect(problemsOf(f), f.key).toEqual([]);
    expect(new Set(dataset.facilities.map((f) => f.key)).size).toBe(dataset.facilities.length);
    expect(dataset.facilities.some((f) => f.city === 'Islamabad')).toBe(true);
    expect(dataset.facilities.some((f) => f.city === 'Rawalpindi')).toBe(true);
    // A parent is always another record in the dataset.
    const keys = new Set(dataset.facilities.map((f) => f.key));
    for (const f of dataset.facilities) if (f.parentKey) expect(keys.has(f.parentKey), f.key).toBe(true);
  });
});
