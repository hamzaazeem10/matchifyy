import { api, isLive, mockDelay } from './api';

/** Facilities, courts and slots use the backend when VITE_LIVE_MODULES includes "venues" (or "all"). */
const venuesMock = () => !isLive('venues');
import { mockCourts } from '@/data/courtsData';
import { getSportById } from '@/data/sportsData';
import type { CourtWithDetails, CourtFormValues } from '@/types';

// In-memory demo store, used until the "venues" module is live.
let courts: CourtWithDetails[] = [...mockCourts];

function toCourtPatch(values: CourtFormValues) {
  return {
    ground_id: values.facilityId,
    name: values.name.trim(),
    sport_id: values.sportId,
    surface_type: values.courtType,
    is_indoor: values.isIndoor === 'indoor',
    capacity: Number(values.capacity),
    base_price_per_hour: Number(values.pricePerHour),
    description: values.description.trim(),
    status: values.status,
    sport: getSportById(values.sportId),
  };
}

export const courtService = {
  /** Mock-only: synchronous view of the current in-memory list (used for cross-service validation). */
  getSnapshot() {
    return [...courts];
  },

  async getAll(): Promise<CourtWithDetails[]> {
    if (venuesMock()) {
      return mockDelay([...courts], 400);
    }
    return api.get<CourtWithDetails[]>('/courts');
  },

  async create(values: CourtFormValues): Promise<CourtWithDetails> {
    if (venuesMock()) {
      const newCourt: CourtWithDetails = {
        id: `crt_${Math.random().toString(36).slice(2, 9)}`,
        created_at: new Date().toISOString(),
        todaysBookingsCount: 0,
        totalSlotsToday: 12,
        ...toCourtPatch(values),
      };
      courts = [newCourt, ...courts];
      return mockDelay(newCourt, 500);
    }
    return api.post<CourtWithDetails>('/courts', values);
  },

  async update(id: string, values: CourtFormValues): Promise<CourtWithDetails> {
    if (venuesMock()) {
      let updated: CourtWithDetails | undefined;
      courts = courts.map((court) => {
        if (court.id !== id) return court;
        updated = { ...court, ...toCourtPatch(values) };
        return updated;
      });
      if (!updated) throw new Error('Court not found');
      return mockDelay(updated, 500);
    }
    return api.put<CourtWithDetails>(`/courts/${id}`, values);
  },

  async setStatus(id: string, status: CourtWithDetails['status']): Promise<CourtWithDetails> {
    if (venuesMock()) {
      let updated: CourtWithDetails | undefined;
      courts = courts.map((court) => {
        if (court.id !== id) return court;
        updated = { ...court, status };
        return updated;
      });
      if (!updated) throw new Error('Court not found');
      return mockDelay(updated, 300);
    }
    return api.patch<CourtWithDetails>(`/courts/${id}/status`, { status });
  },

  async remove(id: string): Promise<{ success: true }> {
    if (venuesMock()) {
      courts = courts.filter((court) => court.id !== id);
      return mockDelay({ success: true }, 400);
    }
    return api.delete(`/courts/${id}`);
  },
};
