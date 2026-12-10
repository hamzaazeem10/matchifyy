import { LOCATION_PRESETS } from '@/data/locations';
import { discoveryService } from './discoveryService';
import type { DiscoverFacility, RecommendationArea, RecommendationQuery, RecommendationResult, VenueRecommendation } from '@/types';

/*
 * Demo mode (no backend) for the "For you" page. A small version of the backend's ranking (src/ai/recommendEngine.ts)
 * over the demo venues, with the same rule: a reason is shown only when the demo data backs it. The demo has no
 * booking history and no map places, so those parts are simply absent here.
 */

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function demoAreas(): RecommendationArea[] {
  return LOCATION_PRESETS.map((p) => {
    const city = /Rawalpindi/.test(p.label) ? 'Rawalpindi' : 'Islamabad';
    return { id: slug(p.label), name: p.label.replace(/, (Islamabad|Rawalpindi)$/, ''), city, lat: p.lat, lng: p.lng };
  });
}

const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-PK')}`;

export async function demoRecommendations(q: RecommendationQuery): Promise<RecommendationResult> {
  const area = q.area ? demoAreas().find((a) => a.id === q.area) : undefined;
  const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : area ? { lat: area.lat, lng: area.lng } : undefined;
  const found = await discoveryService.search({
    sportId: q.sport,
    region: q.city,
    maxPrice: q.maxPrice,
    minRating: q.minRating,
    amenities: q.amenities,
    origin,
    maxDistanceKm: origin ? q.radiusKm : undefined,
    pageSize: 100,
  });
  const sportName = (f: DiscoverFacility) => f.sports.find((s) => s.id === q.sport)?.name;
  const scored = found.data.map((raw): VenueRecommendation => {
    // Rounded like the backend's distances (0.1 km), so the reason and the card agree.
    const f = raw.distanceKm === undefined ? raw : { ...raw, distanceKm: Math.round(raw.distanceKm * 10) / 10 };
    const why: VenueRecommendation['explanations'] = [];
    const name = q.sport ? sportName(f) : undefined;
    if (name) why.push({ code: 'sport', text: `Has ${name}, the sport you chose` });
    if (f.distanceKm !== undefined && f.distanceKm <= 5) why.push({ code: 'nearby', text: `${f.distanceKm < 1 ? 'Under 1 km' : `${f.distanceKm} km`} from ${area?.name ?? 'your location'}` });
    if (f.openSlotsToday > 0) why.push({ code: 'slots', text: `${f.openSlotsToday} open ${f.openSlotsToday === 1 ? 'slot' : 'slots'} today` });
    if (q.amenities?.length) why.push({ code: 'amenities', text: `Has ${q.amenities.map((a) => a.toLowerCase()).join(', ')}` });
    if (q.maxPrice && f.startingPricePerHour > 0) why.push({ code: 'budget', text: `From ${pkr(f.startingPricePerHour)}/hr, within your ${pkr(q.maxPrice)} budget` });
    if (f.reviewsCount >= 3 && f.rating >= 4.2) why.push({ code: 'rating', text: `Rated ${f.rating.toFixed(1)} from ${f.reviewsCount} reviews` });
    const rating = (f.rating * f.reviewsCount + 3.5 * 5) / (f.reviewsCount + 5);
    const near = f.distanceKm === undefined ? (origin ? 0.2 : null) : f.distanceKm <= 2 ? 1 : Math.max(0, 1 - (f.distanceKm - 2) / 18);
    const parts: [number, number][] = [[0.15, Math.min(1, f.openSlotsToday / 6)], [0.12, Math.max(0, (rating - 2.5) / 2.5)]];
    if (q.sport) parts.push([0.2, name ? 1 : 0]);
    if (near !== null) parts.push([0.2, near]);
    const total = parts.reduce((t, [w]) => t + w, 0);
    const score = parts.reduce((t, [w, v]) => t + w * v, 0) / total;
    return {
      facility: f,
      score: Math.round(score * 1000) / 1000,
      matchScore: q.sport || origin ? Math.round(score * 100) : null,
      reasons: why.map((w) => w.text),
      explanations: why,
      openSlots: f.openSlotsToday,
      openSlotsInTime: null,
      ...(f.distanceKm !== undefined ? { distanceKm: f.distanceKm } : {}),
    };
  });
  const open = scored.filter((r) => q.includeFull || r.facility.nextSlot);
  open.sort((a, b) => b.score - a.score || a.facility.name.localeCompare(b.facility.name));
  const pageSize = q.pageSize ?? 6;
  const totalPages = Math.max(1, Math.ceil(open.length / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  return {
    data: open.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total: open.length,
    totalPages,
    location: origin ? { ...origin, label: area?.name ?? 'your location', source: area ? 'area' : 'device', ...(area ? { areaId: area.id } : {}) } : null,
    preferences: { sports: q.sport ? [sportNameOf(found.data, q.sport)].filter(Boolean) as string[] : [], sportSource: q.sport ? 'asked' : null, usualPricePerHour: null, hasHistory: false },
    fullyBooked: scored.length - open.length,
    nearbyUnlisted: null,
  };
}

function sportNameOf(list: DiscoverFacility[], id: string): string | undefined {
  for (const f of list) {
    const s = f.sports.find((x) => x.id === id);
    if (s) return s.name;
  }
  return undefined;
}
