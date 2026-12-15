import { api, isLive, mockDelay } from './api';

/** Facilities, courts and slots use the backend when VITE_LIVE_MODULES includes "venues" (or "all"). */
const venuesMock = () => !isLive('venues');
import { mockFacilities } from '@/data/facilitiesData';
import { approvals } from '@/data/moderation';
import { amenitiesWithDetails } from '@/utils/facilityDetails';
import type { FacilityWithDetails, FacilityFormValues } from '@/types';

// In-memory demo store, used until the "venues" module is live.
let facilities: FacilityWithDetails[] = [...mockFacilities];

function toFacilityPatch(values: FacilityFormValues) {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    address: values.address.trim(),
    city: values.city.trim(),
    phone: values.phone.trim(),
    email: values.email.trim(),
    latitude: values.latitude ? Number(values.latitude) : undefined,
    longitude: values.longitude ? Number(values.longitude) : undefined,
    status: values.status,
    amenities: amenitiesWithDetails(values),
    lighting: values.lighting ?? 'none',
    parkingAvailable: values.parkingAvailable ?? false,
    parkingSpaces: values.parkingAvailable && values.parkingSpaces ? Number(values.parkingSpaces) : null,
    equipment: (values.equipment ?? []).map((i) => ({ name: i.name.trim(), quantity: Number(i.quantity) })),
  };
}

export const groundService = {
  /** Mock-only: folds one review into (delta 1) or out of (delta -1) a facility's average rating and review count. In production the backend maintains these. */
  applyReview(id: string, rating: number, delta: 1 | -1): void {
    facilities = facilities.map((f) => {
      if (f.id !== id) return f;
      const count = f.reviewsCount + delta;
      if (count <= 0) return { ...f, reviewsCount: 0, rating: 0 };
      return { ...f, reviewsCount: count, rating: Math.round(((f.rating * f.reviewsCount + delta * rating) / count) * 1000) / 1000 }; // keep precision: the UI shows one decimal, but rounding here would swallow a single review
    });
  },

  /** Mock-only: synchronous view of the current in-memory list (used for cross-service validation). */
  getSnapshot() {
    return [...facilities];
  },

  async getAll(): Promise<FacilityWithDetails[]> {
    if (venuesMock()) {
      return mockDelay([...facilities], 400);
    }
    return api.get<FacilityWithDetails[]>('/grounds');
  },

  /** One of the owner's own facilities. Someone else's comes back as "not found", like a facility that doesn't exist. */
  async getById(id: string): Promise<FacilityWithDetails> {
    if (venuesMock()) {
      const facility = facilities.find((f) => f.id === id);
      if (!facility) return Promise.reject(new Error('Facility not found.'));
      return mockDelay({ ...facility }, 300);
    }
    return api.get<FacilityWithDetails>(`/grounds/${encodeURIComponent(id)}`);
  },

  async create(
    values: FacilityFormValues,
    sports: FacilityWithDetails['sports']
  ): Promise<FacilityWithDetails> {
    if (venuesMock()) {
      const newFacility: FacilityWithDetails = {
        id: `grd_${Math.random().toString(36).slice(2, 9)}`,
        owner_id: 'usr_owner_01',
        created_at: new Date().toISOString(),
        courtsCount: 0,
        rating: 0,
        reviewsCount: 0,
        todaysBookingsCount: 0,
        startingPricePerHour: 0,
        sports,
        ...toFacilityPatch(values),
      };
      facilities = [newFacility, ...facilities];
      // New facilities are hidden from players until an admin approves them.
      approvals.set(newFacility.id, { facilityId: newFacility.id, ownerId: newFacility.owner_id, submittedAt: newFacility.created_at, status: 'pending' });
      return mockDelay(newFacility, 500);
    }
    return api.post<FacilityWithDetails>('/grounds', values);
  },

  async update(
    id: string,
    values: FacilityFormValues,
    sports: FacilityWithDetails['sports']
  ): Promise<FacilityWithDetails> {
    if (venuesMock()) {
      let updated: FacilityWithDetails | undefined;
      facilities = facilities.map((facility) => {
        if (facility.id !== id) return facility;
        updated = { ...facility, ...toFacilityPatch(values), sports };
        return updated;
      });
      if (!updated) throw new Error('Facility not found');
      return mockDelay(updated, 500);
    }
    return api.put<FacilityWithDetails>(`/grounds/${id}`, values);
  },

  async setStatus(id: string, status: FacilityWithDetails['status']): Promise<FacilityWithDetails> {
    if (venuesMock()) {
      let updated: FacilityWithDetails | undefined;
      facilities = facilities.map((facility) => {
        if (facility.id !== id) return facility;
        updated = { ...facility, status };
        return updated;
      });
      if (!updated) throw new Error('Facility not found');
      return mockDelay(updated, 300);
    }
    return api.patch<FacilityWithDetails>(`/grounds/${id}/status`, { status });
  },

  async remove(id: string): Promise<{ success: true }> {
    if (venuesMock()) {
      facilities = facilities.filter((facility) => facility.id !== id);
      return mockDelay({ success: true }, 400);
    }
    return api.delete(`/grounds/${id}`);
  },
};
