import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Lighting, Sport, VenueDetails } from './types';

/*
 * A ground owner's own facilities, courts and slots (proposal 6.2, 6.4 and 6.11), as the website's Facilities, Courts
 * and Slots pages use them. The API only ever answers with the signed-in owner's own venues (403/404 otherwise).
 */

export type FacilityStatus = 'active' | 'temporarily_closed' | 'inactive';
export type CourtStatus = 'active' | 'maintenance' | 'inactive';
export type SlotStatus = 'available' | 'booked' | 'blocked';

export interface OwnFacility extends VenueDetails {
  id: string;
  name: string;
  description: string;
  address: string;
  city: string;
  latitude?: number;
  longitude?: number;
  phone: string;
  email: string;
  status: FacilityStatus;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  sports: Sport[];
  amenities: string[];
  courtsCount: number;
  rating: number;
  reviewsCount: number;
  todaysBookingsCount: number;
  startingPricePerHour: number;
}

export interface OwnCourt {
  id: string;
  ground_id: string;
  sport_id: string;
  name: string;
  surface_type: string;
  is_indoor: boolean;
  description: string;
  capacity?: number;
  status: CourtStatus;
  base_price_per_hour: number;
  sport: Sport;
  todaysBookingsCount: number;
  totalSlotsToday: number;
}

export interface OwnSlot {
  id: string;
  court_id: string;
  date: string;
  start_time: string;
  end_time: string;
  price: number;
  status: SlotStatus;
  base_price?: number;
  pricing_rule?: { id: string; name: string };
}

/** What the facility form sends: the same fields as the website's form (FacilityFormValues). */
export interface FacilityInput {
  name: string;
  description: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  latitude: number | null;
  longitude: number | null;
  sportIds: string[];
  status: FacilityStatus;
  amenities: string[];
  lighting: Lighting;
  parkingAvailable: boolean;
  parkingSpaces: number | null;
  equipment: { name: string; quantity: number }[];
}

export interface CourtInput {
  facilityId: string;
  name: string;
  sportId: string;
  courtType: string;
  isIndoor: 'indoor' | 'outdoor';
  capacity: number;
  pricePerHour: number;
  description: string;
  status: CourtStatus;
}

export interface SlotInput {
  court_id: string;
  date: string;
  start_time: string;
  end_time: string;
  price: number;
}

export interface BulkSlotInput {
  court_id: string;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  price: number;
}

const id = (value: string) => encodeURIComponent(value);

export const useOwnFacilities = () => useQuery({ queryKey: ['owner', 'facilities'], queryFn: ({ signal }) => api.get<OwnFacility[]>('/grounds', { signal }) });
export const useOwnFacility = (facilityId: string) =>
  useQuery({ queryKey: ['owner', 'facility', facilityId], queryFn: ({ signal }) => api.get<OwnFacility>(`/grounds/${id(facilityId)}`, { signal }), enabled: !!facilityId });
/** Every court of every facility the owner runs; screens pick one facility's. */
export const useOwnCourts = () => useQuery({ queryKey: ['owner', 'courts'], queryFn: ({ signal }) => api.get<OwnCourt[]>('/courts', { signal }) });
export const useOwnSlots = (date: string) =>
  useQuery({ queryKey: ['owner', 'slots', date], queryFn: ({ signal }) => api.get<OwnSlot[]>('/slots', { params: { date }, signal }), staleTime: 0 });

/** A change to venues also changes what players see, the owner's home figures and free times. */
function useVenueChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "this slot is booked" means what is on screen is out of date.
    onSettled: () => {
      for (const key of ['owner', 'dashboard', 'facilities', 'facility', 'availability']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useSaveFacility = () =>
  useVenueChange(({ facilityId, input }: { facilityId?: string; input: FacilityInput }) =>
    facilityId ? api.put<OwnFacility>(`/grounds/${id(facilityId)}`, input) : api.post<OwnFacility>('/grounds', input),
  );
export const useSetFacilityStatus = () =>
  useVenueChange(({ facilityId, status }: { facilityId: string; status: FacilityStatus }) => api.patch<OwnFacility>(`/grounds/${id(facilityId)}/status`, { status }));

export const useSaveCourt = () =>
  useVenueChange(({ courtId, input }: { courtId?: string; input: CourtInput }) =>
    courtId ? api.put<OwnCourt>(`/courts/${id(courtId)}`, input) : api.post<OwnCourt>('/courts', input),
  );
export const useSetCourtStatus = () =>
  useVenueChange(({ courtId, status }: { courtId: string; status: CourtStatus }) => api.patch<OwnCourt>(`/courts/${id(courtId)}/status`, { status }));

export const useCreateSlot = () => useVenueChange((input: SlotInput) => api.post<OwnSlot>('/slots', input));
export const useBulkSlots = () => useVenueChange((input: BulkSlotInput) => api.post<{ created: number; skipped: number }>('/slots/bulk', input));
export const useSetSlotStatus = () =>
  useVenueChange(({ slotId, status }: { slotId: string; status: 'available' | 'blocked' }) => api.patch<OwnSlot>(`/slots/${id(slotId)}/status`, { status }));
export const useDeleteSlot = () => useVenueChange((slotId: string) => api.delete<{ success: true }>(`/slots/${id(slotId)}`));

export const facilityStatusLabels: Record<FacilityStatus, string> = { active: 'Open', temporarily_closed: 'Temporarily closed', inactive: 'Inactive' };
export const courtStatusLabels: Record<CourtStatus, string> = { active: 'Active', maintenance: 'Maintenance', inactive: 'Inactive' };
export const approvalLabels: Record<OwnFacility['approvalStatus'], string> = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Not approved' };
