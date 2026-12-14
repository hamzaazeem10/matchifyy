import { api, ApiRequestError, isLive, mockDelay } from './api';

/** Player discovery uses the backend when VITE_LIVE_MODULES includes "venues" (or "all"). */
const venuesMock = () => !isLive('venues');
import { courtService } from './courtService';
import { groundService } from './groundService';
import { settingsService } from './settingsService';
import { slotService } from './slotService';
import { AMENITIES_BY_FACILITY, DEFAULT_AMENITIES, OPENING_HOURS } from '@/data/facilityExtras';
import { reviewService } from './reviewService';
import { isFacilityVisible } from '@/data/moderation';
import { haversineKm } from '@/utils/geo';
import { parseLocation } from '@/utils/location';
import { hasTimePassed } from '@/utils/slotTime';
import type {
  MapResult,
  AuthUser,
  CourtAvailability,
  CourtWithDetails,
  DiscoverFacility,
  DiscoverQuery,
  DiscoverResult,
  FacilityDetail,
  FacilityWithDetails,
  GeoPoint,
  Slot,
  Sport,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK. In production these are server queries (search + geo distance sort + availability). They are computed
// here from the live court, facility and slot records, so a court sent to maintenance, a blocked slot, or a
// freed (cancelled) slot is reflected for players immediately. Players only ever see ACTIVE facilities with at
// least one ACTIVE court, and only slots that are still bookable.
// ---------------------------------------------------------------------------

export const DEFAULT_DISCOVER_PAGE_SIZE = 9;

const isBookable = (s: Slot) => s.status === 'available' && !hasTimePassed(s.date, s.start_time);

function summarize(facility: FacilityWithDetails, courts: CourtWithDetails[], slots: Slot[], origin?: GeoPoint): DiscoverFacility | null {
  const mine = courts.filter((c) => c.ground_id === facility.id && c.status === 'active');
  if (facility.status !== 'active' || mine.length === 0 || !isFacilityVisible(facility.id)) return null;

  const courtIds = new Set(mine.map((c) => c.id));
  const open = slots.filter((s) => courtIds.has(s.court_id) && isBookable(s)).sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));
  const next = open[0];
  const sports = new Map<string, Sport>();
  mine.forEach((c) => sports.set(c.sport.id, c.sport));
  const { area, region } = parseLocation(facility.city);
  const today = new Date();
  const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  return {
    id: facility.id,
    name: facility.name,
    address: facility.address,
    area,
    region,
    rating: facility.rating,
    reviewsCount: facility.reviewsCount,
    sports: [...sports.values()],
    amenities: facility.amenities ?? AMENITIES_BY_FACILITY[facility.id] ?? DEFAULT_AMENITIES,
    courtsCount: mine.length,
    startingPricePerHour: Math.min(...mine.map((c) => c.base_price_per_hour)),
    openSlotsToday: open.filter((s) => s.date === todayISO).length,
    nextSlot: next && {
      date: next.date,
      startTime: next.start_time,
      endTime: next.end_time,
      courtName: mine.find((c) => c.id === next.court_id)?.name ?? '',
    },
    distanceKm:
      origin && facility.latitude !== undefined && facility.longitude !== undefined
        ? haversineKm(origin, { lat: facility.latitude, lng: facility.longitude })
        : undefined,
    latitude: facility.latitude,
    longitude: facility.longitude,
  };
}

function matches(f: DiscoverFacility, q: DiscoverQuery): boolean {
  if (q.sportId && q.sportId !== 'all' && !f.sports.some((s) => s.id === q.sportId)) return false;
  if (q.region && q.region !== 'all' && f.region !== q.region) return false;
  if (q.maxPrice !== undefined && f.startingPricePerHour > q.maxPrice) return false;
  if (q.minRating !== undefined && f.rating < q.minRating) return false;
  if (q.hasOpenSlots && !f.nextSlot) return false;
  if (q.maxDistanceKm !== undefined && (f.distanceKm === undefined || f.distanceKm > q.maxDistanceKm)) return false;
  if (q.amenities?.length && !q.amenities.every((a) => f.amenities?.includes(a))) return false;
  if (q.search?.trim()) {
    const needle = q.search.trim().toLowerCase();
    const haystack = [f.name, f.address, f.area, f.region, ...f.sports.map((s) => s.name)].join(' ').toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function sortFacilities(list: DiscoverFacility[], sort: DiscoverQuery['sort'], hasOrigin: boolean): DiscoverFacility[] {
  const copy = [...list];
  const byName = (a: DiscoverFacility, b: DiscoverFacility) => a.name.localeCompare(b.name);
  switch (sort === 'distance' && !hasOrigin ? 'recommended' : sort) {
    case 'rating':
      return copy.sort((a, b) => b.rating - a.rating || b.reviewsCount - a.reviewsCount || byName(a, b));
    case 'price_asc':
      return copy.sort((a, b) => a.startingPricePerHour - b.startingPricePerHour || byName(a, b));
    case 'price_desc':
      return copy.sort((a, b) => b.startingPricePerHour - a.startingPricePerHour || byName(a, b));
    case 'distance':
      return copy.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || byName(a, b));
    default: {
      // "Recommended" favours well-rated places with plenty of reviews: rating weighted by review volume.
      const score = (f: DiscoverFacility) => f.rating * Math.log10(f.reviewsCount + 10);
      return copy.sort((a, b) => score(b) - score(a) || byName(a, b));
    }
  }
}

/** The API's bounding-box parameters for "search this area". */
const bboxParams = (q: DiscoverQuery) =>
  q.bbox ? { min_lat: q.bbox.minLat, max_lat: q.bbox.maxLat, min_lng: q.bbox.minLng, max_lng: q.bbox.maxLng } : {};

/** Demo mode: the same box rule as the API. */
const inBox = (f: DiscoverFacility, q: DiscoverQuery) =>
  !q.bbox || (f.latitude !== undefined && f.longitude !== undefined && f.latitude >= q.bbox.minLat && f.latitude <= q.bbox.maxLat && f.longitude >= q.bbox.minLng && f.longitude <= q.bbox.maxLng);

export const discoveryService = {
  async search(query: DiscoverQuery = {}): Promise<DiscoverResult> {
    if (venuesMock()) {
      const courts = courtService.getSnapshot();
      const slots = slotService.getSnapshot();
      const all = groundService
        .getSnapshot()
        .map((f) => summarize(f, courts, slots, query.origin))
        .filter((f): f is DiscoverFacility => f !== null);

      const filtered = sortFacilities(all.filter((f) => matches(f, query) && inBox(f, query)), query.sort, !!query.origin);
      const pageSize = query.pageSize ?? DEFAULT_DISCOVER_PAGE_SIZE;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
      return mockDelay({ data: filtered.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages }, 400);
    }
    return api.get<DiscoverResult>('/facilities', {
      params: {
        search: query.search,
        sport_id: query.sportId,
        region: query.region,
        max_price: query.maxPrice,
        min_rating: query.minRating,
        has_open_slots: query.hasOpenSlots,
        max_distance_km: query.maxDistanceKm,
        amenities: query.amenities?.length ? query.amenities.join(',') : undefined,
        sort: query.sort,
        lat: query.origin?.lat,
        lng: query.origin?.lng,
        ...bboxParams(query),
        page: query.page,
        page_size: query.pageSize,
      },
    });
  },

  /** Every facility matching the same filters as `search`, for the map (paging is ignored). */
  async mapPins(query: DiscoverQuery = {}): Promise<MapResult> {
    if (venuesMock()) {
      const courts = courtService.getSnapshot();
      const slots = slotService.getSnapshot();
      const all = sortFacilities(
        groundService
          .getSnapshot()
          .map((f) => summarize(f, courts, slots, query.origin))
          .filter((f): f is DiscoverFacility => f !== null)
          .filter((f) => matches(f, query) && inBox(f, query)),
        query.sort,
        !!query.origin
      );
      const placed = all.filter((f) => f.latitude !== undefined && f.longitude !== undefined);
      return mockDelay(
        {
          pins: placed.map((f) => ({
            id: f.id,
            name: f.name,
            area: f.area,
            region: f.region,
            lat: f.latitude as number,
            lng: f.longitude as number,
            sports: f.sports.map((s) => s.name),
            startingPricePerHour: f.startingPricePerHour,
            rating: f.rating,
            reviewsCount: f.reviewsCount,
            ...(f.distanceKm !== undefined ? { distanceKm: f.distanceKm } : {}),
            ...(f.nextSlot ? { nextSlot: f.nextSlot } : {}),
          })),
          withoutLocation: all.length - placed.length,
        },
        350
      );
    }
    return api.get<MapResult>('/facilities/map', {
      params: {
        search: query.search,
        sport_id: query.sportId,
        region: query.region,
        max_price: query.maxPrice,
        min_rating: query.minRating,
        has_open_slots: query.hasOpenSlots,
        max_distance_km: query.maxDistanceKm,
        amenities: query.amenities?.length ? query.amenities.join(',') : undefined,
        sort: query.sort,
        lat: query.origin?.lat,
        lng: query.origin?.lng,
        ...bboxParams(query),
      },
    });
  },

  async getFacility(id: string, viewer?: AuthUser): Promise<FacilityDetail> {
    if (venuesMock()) {
      const facility = groundService.getSnapshot().find((f) => f.id === id);
      const courts = courtService.getSnapshot();
      const summary = facility && summarize(facility, courts, slotService.getSnapshot());
      if (!facility || !summary) throw new ApiRequestError('Facility not found. It may no longer be available.', 404);

      const playerCourts = courts
        .filter((c) => c.ground_id === id && c.status === 'active')
        .map((c) => ({
          id: c.id,
          name: c.name,
          sport: c.sport,
          surface: c.surface_type,
          isIndoor: c.is_indoor,
          capacity: c.capacity,
          pricePerHour: c.base_price_per_hour,
          description: c.description,
        }));

      return mockDelay(
        {
          ...summary,
          description: facility.description,
          phone: facility.phone,
          latitude: facility.latitude,
          longitude: facility.longitude,
          amenities: facility.amenities ?? AMENITIES_BY_FACILITY[id] ?? DEFAULT_AMENITIES,
          lighting: facility.lighting,
          parkingAvailable: facility.parkingAvailable,
          parkingSpaces: facility.parkingSpaces,
          equipment: facility.equipment,
          openingHours: OPENING_HOURS,
          rules: (({ autoConfirm, requireAdvancePayment, freeCancellationHours, advanceBookingDays }) => ({ autoConfirm, requireAdvancePayment, freeCancellationHours, advanceBookingDays }))(settingsService.peekBookingSettings(facility.owner_id)),
          courts: playerCourts,
          reviews: reviewService.listForGround(id),
          canReview: viewer ? reviewService.eligibility(viewer, id) : { allowed: false },
        },
        400
      );
    }
    return api.get<FacilityDetail>(`/facilities/${id}`);
  },

  /** Bookable slots (available and not yet started) for every active court of a facility on one date. */
  async getAvailability(facilityId: string, date: string): Promise<CourtAvailability[]> {
    if (venuesMock()) {
      if (!isFacilityVisible(facilityId)) return mockDelay([], 350);
      const courts = courtService.getSnapshot().filter((c) => c.ground_id === facilityId && c.status === 'active');
      const slots = slotService.getSnapshot().filter((s) => s.date === date && isBookable(s));
      return mockDelay(
        courts.map((court) => ({
          courtId: court.id,
          slots: slots
            .filter((s) => s.court_id === court.id)
            .sort((a, b) => a.start_time.localeCompare(b.start_time))
            .map((s) => ({ id: s.id, startTime: s.start_time, endTime: s.end_time, price: s.price })),
        })),
        350
      );
    }
    return api.get<CourtAvailability[]>(`/facilities/${facilityId}/availability`, { params: { date } });
  },
};
