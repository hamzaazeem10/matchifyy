import type { CourtStatus, CourtFormValues } from '@/types';

export const courtStatusOptions: { value: CourtStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'inactive', label: 'Inactive' },
];

export const emptyCourtFormValues: CourtFormValues = {
  facilityId: '',
  name: '',
  sportId: '',
  courtType: '',
  isIndoor: '',
  capacity: '',
  pricePerHour: '',
  description: '',
  status: 'active',
};
