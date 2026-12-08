import { api, ApiRequestError, isLive, mockDelay } from './api';
import { groundService } from './groundService';
import type { StaffInput, StaffMember } from '@/types';

/*
 * Front-desk staff (live when VITE_LIVE_MODULES includes "staff"). Staff see the schedule and bookings of the
 * facilities they're given and can confirm, take payment at the desk, cancel and record attendance — never
 * money totals, refunds, pricing or facility settings. A new person gets an email to choose their password.
 */

let store: StaffMember[] = [];
let nextId = 1;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^(\+92|0092|0)3\d{9}$/;

export function validateStaff(input: StaffInput): Partial<Record<keyof StaffInput, string>> {
  const errors: Partial<Record<keyof StaffInput, string>> = {};
  if (input.fullName.trim().length < 3) errors.fullName = 'Enter their full name (at least 3 characters).';
  if (!EMAIL.test(input.email.trim())) errors.email = 'Enter a valid email address.';
  if (!PHONE.test(input.phone.replace(/[\s\-()]/g, ''))) errors.phone = 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.';
  if (input.facilityIds.length === 0) errors.facilityIds = 'Choose at least one facility.';
  return errors;
}

const facilitiesFor = (ids: string[]) =>
  groundService
    .getSnapshot()
    .filter((f) => ids.includes(f.id))
    .map((f) => ({ id: f.id, name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

export const staffService = {
  async list(): Promise<StaffMember[]> {
    if (!isLive('staff')) return mockDelay([...store].sort((a, b) => a.fullName.localeCompare(b.fullName)), 250);
    return api.get<StaffMember[]>('/staff');
  },

  async add(input: StaffInput): Promise<StaffMember> {
    if (!isLive('staff')) {
      const first = Object.values(validateStaff(input))[0];
      if (first) throw new ApiRequestError(first, 400);
      if (store.some((s) => s.email.toLowerCase() === input.email.trim().toLowerCase())) throw new ApiRequestError('This person already works at the facilities you chose.', 409);
      const member: StaffMember = {
        id: `stf_${nextId++}`,
        fullName: input.fullName.trim(),
        email: input.email.trim().toLowerCase(),
        phone: input.phone,
        facilities: facilitiesFor(input.facilityIds),
        addedAt: new Date().toISOString(),
        status: 'invited',
      };
      store = [...store, member];
      return mockDelay(member, 350);
    }
    return api.post<StaffMember>('/staff', input);
  },

  async setFacilities(id: string, facilityIds: string[]): Promise<StaffMember> {
    if (!isLive('staff')) {
      if (facilityIds.length === 0) throw new ApiRequestError('Choose at least one facility.', 400);
      const member = store.find((s) => s.id === id);
      if (!member) throw new ApiRequestError('That staff member isn’t at any of your facilities.', 404);
      const updated = { ...member, facilities: facilitiesFor(facilityIds) };
      store = store.map((s) => (s.id === id ? updated : s));
      return mockDelay(updated, 300);
    }
    return api.put<StaffMember>(`/staff/${id}`, { facilityIds });
  },

  async remove(id: string): Promise<{ success: true }> {
    if (!isLive('staff')) {
      store = store.filter((s) => s.id !== id);
      return mockDelay({ success: true as const }, 250);
    }
    return api.delete<{ success: true }>(`/staff/${id}`);
  },

  async resendInvite(id: string): Promise<{ success: true }> {
    if (!isLive('staff')) return mockDelay({ success: true as const }, 250);
    return api.post<{ success: true }>(`/staff/${id}/resend-invite`);
  },
};
