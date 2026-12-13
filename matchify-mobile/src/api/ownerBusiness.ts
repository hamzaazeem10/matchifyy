import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Booking, BookingStatus, Paginated, PaymentStatus } from './types';

/*
 * The business side of running venues (proposal 6.4, 6.7, 6.8 and 6.11), as the website's Schedule, Payments, Pricing,
 * Staff and cancellation-policy pages use it. Payments, pricing, staff and policies answer to owners only; the day
 * schedule to owners and their staff. The API scopes every answer to the venues the caller runs.
 */

const id = (value: string) => encodeURIComponent(value);
const nextPage = (last: Paginated<unknown>) => (last.page < last.totalPages ? last.page + 1 : undefined);

// ------------------------------------------------------------------ day schedule
/** Every booking on one day at the caller's venues (owners: their own; staff: where they work). */
export const useDayBookings = (date: string) =>
  useQuery({
    queryKey: ['bookings', 'day', date],
    queryFn: ({ signal }) => api.get<Paginated<Booking & { slot_id: string; court_id: string }>>('/bookings', { params: { from: date, to: date, status: 'all', sort: 'date_asc', page_size: 200 }, signal }),
    staleTime: 0,
  });

// ------------------------------------------------------------------ payments
export interface OwnerPayment {
  id: string;
  bookingId: string;
  bookingReference: string;
  bookingStatus: BookingStatus;
  bookingDate: string;
  startTime: string;
  endTime: string;
  playerName: string;
  facilityName: string;
  courtName: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  createdAt: string;
}

export interface PaymentSummary {
  revenueToday: number;
  revenueWeek: number;
  revenueMonth: number;
  pendingAmount: number;
  pendingCount: number;
  refundedAmount: number;
  refundedCount: number;
}

export type PaymentFilter = 'all' | 'paid' | 'pending' | 'refunded';

export const usePaymentSummary = () => useQuery({ queryKey: ['payments', 'summary'], queryFn: ({ signal }) => api.get<PaymentSummary>('/payments/summary', { signal }) });
export const usePayments = (status: PaymentFilter) =>
  useInfiniteQuery({
    queryKey: ['payments', 'list', status],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<OwnerPayment> & { counts: Record<PaymentFilter, number> }>('/payments', { params: { status, page: pageParam, page_size: 20 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

/** A paid payment of a booking that is over (cancelled or played) can be given back. Live bookings are cancelled instead. */
export const canRefund = (p: OwnerPayment) => p.status === 'paid' && (p.bookingStatus === 'cancelled' || p.bookingStatus === 'completed');

export function useRefund() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (paymentId: string) => api.post<OwnerPayment>(`/payments/${id(paymentId)}/refund`),
    onSettled: () => {
      for (const key of ['payments', 'wallet', 'dashboard', 'bookings', 'booking']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

// ------------------------------------------------------------------ pricing rules
export interface PricingRule {
  id: string;
  facilityId: string;
  facilityName: string;
  courtId?: string;
  courtName?: string;
  name: string;
  /** 1 = Monday ... 7 = Sunday */
  days: number[];
  startTime: string;
  endTime: string;
  adjustType: 'percent' | 'fixed';
  adjustValue: number;
  validFrom?: string;
  validTo?: string;
  active: boolean;
  openSlots: number;
}

export interface RuleInput {
  facilityId: string;
  courtId: string | null;
  name: string;
  days: number[];
  startTime: string;
  endTime: string;
  adjustType: 'percent' | 'fixed';
  adjustValue: number;
  active: boolean;
}

export const usePricingRules = (facilityId: string) =>
  useQuery({ queryKey: ['owner', 'pricing', facilityId], queryFn: ({ signal }) => api.get<PricingRule[]>('/pricing/rules', { params: { facility_id: facilityId }, signal }) });

function usePricingChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => {
      for (const key of ['owner', 'availability', 'facility', 'facilities']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}
export const useSaveRule = () =>
  usePricingChange(({ ruleId, input }: { ruleId?: string; input: RuleInput }) => (ruleId ? api.put<PricingRule>(`/pricing/rules/${id(ruleId)}`, input) : api.post<PricingRule>('/pricing/rules', input)));
export const useToggleRule = () => usePricingChange(({ ruleId, active }: { ruleId: string; active: boolean }) => api.patch<PricingRule>(`/pricing/rules/${id(ruleId)}/status`, { active }));
export const useDeleteRule = () => usePricingChange((ruleId: string) => api.delete(`/pricing/rules/${id(ruleId)}`));
/** Re-prices the facility's open, upcoming slots from the rules. Booked slots keep the price they were booked at. */
export const useApplyRules = () => usePricingChange((facilityId: string) => api.post<{ updated: number }>('/pricing/apply', { facilityId }));

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const describeDays = (days: number[]) => {
  const sorted = [...days].sort();
  if (sorted.length === 7) return 'Every day';
  if (sorted.join() === '1,2,3,4,5') return 'Weekdays';
  if (sorted.join() === '6,7') return 'Weekends';
  return sorted.map((d) => WEEKDAYS[d - 1]).join(', ');
};
export const describeAdjust = (r: Pick<PricingRule, 'adjustType' | 'adjustValue'>) =>
  r.adjustType === 'percent' ? `${r.adjustValue > 0 ? '+' : ''}${r.adjustValue}%` : `PKR ${r.adjustValue.toLocaleString('en-US')}/hr`;

// ------------------------------------------------------------------ staff
export interface StaffMember {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  facilities: { id: string; name: string }[];
  status: 'active' | 'invited' | 'suspended';
  lastActiveAt?: string;
}

export const useStaff = () => useQuery({ queryKey: ['owner', 'staff'], queryFn: ({ signal }) => api.get<StaffMember[]>('/staff', { signal }) });

function useStaffChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: change, onSettled: () => client.invalidateQueries({ queryKey: ['owner', 'staff'] }) });
}
export const useAddStaff = () =>
  useStaffChange((input: { fullName: string; email: string; phone: string; facilityIds: string[] }) => api.post<StaffMember>('/staff', input));
export const useSetStaffFacilities = () =>
  useStaffChange(({ staffId, facilityIds }: { staffId: string; facilityIds: string[] }) => api.put<StaffMember>(`/staff/${id(staffId)}`, { facilityIds }));
export const useRemoveStaff = () => useStaffChange((staffId: string) => api.delete(`/staff/${id(staffId)}`));
export const useResendInvite = () => useStaffChange((staffId: string) => api.post(`/staff/${id(staffId)}/resend-invite`));

// ------------------------------------------------------------------ cancellation policy
export interface CancellationPolicy {
  freeHours: number;
  tiers: { hoursBefore: number; refundPercent: number }[];
}

export const usePolicy = (facilityId: string) =>
  useQuery({
    queryKey: ['owner', 'policy', facilityId],
    queryFn: ({ signal }) => api.get<{ policy: CancellationPolicy; custom: boolean; editable: boolean }>(`/grounds/${id(facilityId)}/cancellation-policy`, { signal }),
  });
export function useSavePolicy() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ facilityId, policy }: { facilityId: string; policy: CancellationPolicy }) => api.put(`/grounds/${id(facilityId)}/cancellation-policy`, policy),
    onSettled: () => client.invalidateQueries({ queryKey: ['owner', 'policy'] }),
  });
}

/** The server's rules for a policy (attendance/rules.ts): tiers inside the free window, each later and smaller. Null when fine. */
export function policyProblem(p: CancellationPolicy): string | null {
  if (!Number.isInteger(p.freeHours) || p.freeHours < 0 || p.freeHours > 168) return 'Free cancellation: use 0 to 168 whole hours.';
  if (p.tiers.length > 4) return 'Use at most 4 refund tiers.';
  for (const [i, t] of p.tiers.entries()) {
    if (!Number.isInteger(t.hoursBefore) || t.hoursBefore < 0 || t.hoursBefore > 167) return `Tier ${i + 1}: use 0 to 167 whole hours.`;
    if (!Number.isInteger(t.refundPercent) || t.refundPercent < 1 || t.refundPercent > 99) return `Tier ${i + 1}: refund 1% to 99% (the free window gives 100%).`;
    if (t.hoursBefore >= p.freeHours) return `Tier ${i + 1} must start after the free-cancellation window ends.`;
    const prev = p.tiers[i - 1];
    if (prev && t.hoursBefore >= prev.hoursBefore) return 'List tiers from earliest to latest cutoff.';
    if (prev && t.refundPercent >= prev.refundPercent) return 'Each later tier must refund less.';
  }
  return null;
}
