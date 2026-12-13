import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AdminFacility, Paginated, RoleName } from './types';

/*
 * Admin tools (proposal 6.10 and 6.12) and the analytics owners and admins share, as the website's Admin pages use
 * them. Every route here answers to admins only, except /analytics, which owners may call for their own venues: the
 * API scopes that answer by role, so an owner never sees another owner's numbers.
 */

const id = (value: string) => encodeURIComponent(value);
const nextPage = (last: Paginated<unknown>) => (last.page < last.totalPages ? last.page + 1 : undefined);
const PAGE = 20;

// ------------------------------------------------------------------ facilities
export type HiddenReason = 'owner_inactive' | 'removed' | 'closed' | 'no_courts';
export interface AdminFacilityRow extends AdminFacility {
  ownerId: string;
  status: 'active' | 'temporarily_closed' | 'inactive';
  approvalReason?: string;
  hiddenReason?: HiddenReason;
  rating: number;
}

export const hiddenLabels: Record<HiddenReason, string> = {
  owner_inactive: 'Hidden: the owner’s account is suspended',
  removed: 'Hidden: removed by the owner',
  closed: 'Hidden: closed',
  no_courts: 'Hidden: no court players can book',
};

export type ApprovalFilter = 'pending' | 'approved' | 'rejected' | 'all';
export const useAdminFacilities = (approval: ApprovalFilter, search: string) =>
  useInfiniteQuery({
    queryKey: ['admin', 'facilities', approval, search],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<AdminFacilityRow> & { pendingCount: number }>('/admin/facilities', {
        params: { approval, page: pageParam, pageSize: PAGE, ...(search ? { search } : {}) },
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

/** Close an approved facility (it disappears from Discover) or open it again. The owner is told either way. */
export function useSetFacilityVisibility() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ facilityId, status }: { facilityId: string; status: 'active' | 'inactive' }) =>
      api.patch<AdminFacilityRow>(`/admin/facilities/${id(facilityId)}/status`, { status }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin'] });
      void client.invalidateQueries({ queryKey: ['dashboard', 'admin'] });
      void client.invalidateQueries({ queryKey: ['facilities'] });
    },
  });
}

// ------------------------------------------------------------------ users
export type UserStatus = 'active' | 'suspended' | 'deactivated';
export interface AdminUser {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  role: RoleName;
  joinedAt: string;
  status: UserStatus;
  suspension?: { reason: string; at: string };
  reliabilityScore?: number;
  lastActiveAt?: string;
  bookingsCount: number;
  matchesCount: number;
}

export const MIN_SUSPENSION_REASON = 10;
export const statusLabels: Record<UserStatus, string> = { active: 'Active', suspended: 'Suspended', deactivated: 'Closed by owner' };

export const useAdminUsers = (role: RoleName | 'all', status: UserStatus | 'all', search: string) =>
  useInfiniteQuery({
    queryKey: ['admin', 'users', role, status, search],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<AdminUser>>('/admin/users', { params: { role, status, page: pageParam, pageSize: PAGE, ...(search ? { search } : {}) }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

/** Suspending signs the person out everywhere and tells them why; reinstating lets them sign in again. */
export function useSetSuspension() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, suspended, reason }: { userId: string; suspended: boolean; reason?: string }) =>
      api.patch<AdminUser>(`/admin/users/${id(userId)}/suspension`, suspended ? { suspended, reason } : { suspended }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin'] });
      void client.invalidateQueries({ queryKey: ['dashboard', 'admin'] });
    },
  });
}

/** Why a suspension can't be sent yet, or null when it can. */
export const suspensionProblem = (reason: string) =>
  reason.trim().length < MIN_SUSPENSION_REASON ? `Give a reason (at least ${MIN_SUSPENSION_REASON} characters). They see it when they try to sign in.` : null;

// ------------------------------------------------------------------ reviews
export type ReviewKind = 'facility' | 'player';
export interface AdminReview {
  id: string;
  kind: ReviewKind;
  subjectName: string;
  reviewerName: string;
  rating: number;
  comment?: string;
  createdAt: string;
}

export const useAdminReviews = (kind: ReviewKind | 'all', lowOnly: boolean) =>
  useInfiniteQuery({
    queryKey: ['admin', 'reviews', kind, lowOnly],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<AdminReview>>('/admin/reviews', { params: { kind, page: pageParam, pageSize: PAGE, ...(lowOnly ? { maxRating: 2 } : {}) }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

/** Removing a review recalculates the venue's rating or the player's reliability score on the server. */
export function useRemoveReview() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (review: Pick<AdminReview, 'id' | 'kind'>) =>
      api.delete(`/admin/${review.kind === 'facility' ? 'ground-reviews' : 'player-reviews'}/${id(review.id)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['admin', 'reviews'] });
      void client.invalidateQueries({ queryKey: ['facility'] });
      void client.invalidateQueries({ queryKey: ['facilities'] });
    },
  });
}

// ------------------------------------------------------------------ analytics
export interface AnalyticsReport {
  range: { from: string; to: string; days: number };
  kpis: {
    totalBookings: number;
    revenue: number;
    utilization: number;
    bookedHours: number;
    availableHours: number;
    cancellationRate: number;
    activePlayers: number;
  };
  statusBreakdown: { pending: number; confirmed: number; completed: number; cancelled: number };
  trend: { date: string; label: string; bookings: number; cancelled: number; revenue: number }[];
  peakHours: { hour: number; label: string; bookings: number }[];
  peakDays: { day: string; bookings: number }[];
  courts: { courtId: string; name: string; facilityName: string; sportName: string; bookings: number; revenue: number; utilization: number }[];
  sports: { sportId: string; name: string; bookings: number; revenue: number; share: number }[];
  customers: { newPlayers: number; returningPlayers: number; topPlayers: { playerId: string; name: string; bookings: number; spent: number }[] };
  highlights: { busiestHour?: string; busiestDay?: string; topCourt?: string; topSport?: string };
  /** Admins only. */
  userActivity?: {
    newUsers: number;
    activeUsers: number;
    signIns: number;
    newUsersByRole: Partial<Record<RoleName, number>>;
  };
}

/** The periods the screen offers, in days ending today. The API allows up to a year. */
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

export const useAnalytics = (from: string, to: string, facilityId: string | null) =>
  useQuery({
    queryKey: ['analytics', from, to, facilityId ?? 'all'],
    queryFn: ({ signal }) => api.get<AnalyticsReport>('/analytics', { params: { from, to, ...(facilityId ? { ground_id: facilityId } : {}) }, signal }),
    placeholderData: keepPreviousData,
  });
