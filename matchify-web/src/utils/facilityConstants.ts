import type { GroundStatus, FacilityFormValues } from '@/types';

export const facilityStatusOptions: { value: GroundStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'temporarily_closed', label: 'Temporarily Closed' },
  { value: 'inactive', label: 'Inactive' },
];

export const emptyFacilityFormValues: FacilityFormValues = {
  name: '',
  description: '',
  address: '',
  city: '',
  phone: '',
  email: '',
  latitude: '',
  longitude: '',
  sportIds: [],
  status: 'active',
  amenities: [],
  lighting: 'none',
  parkingAvailable: false,
  parkingSpaces: '',
  equipment: [],
};
