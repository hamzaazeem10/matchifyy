import { detailFormValues } from '@/utils/facilityDetails';
import type { FacilityFormValues, FacilityWithDetails } from '@/types';

/** The form's starting values for an existing facility. */
export function facilityFormValuesOf(facility: FacilityWithDetails): FacilityFormValues {
  return {
    name: facility.name,
    description: facility.description ?? '',
    address: facility.address,
    city: facility.city,
    phone: facility.phone,
    email: facility.email,
    latitude: facility.latitude?.toString() ?? '',
    longitude: facility.longitude?.toString() ?? '',
    sportIds: facility.sports.map((s) => s.id),
    status: facility.status,
    amenities: facility.amenities ?? [],
    ...detailFormValues(facility),
  };
}
