import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isPlayer } from '@/lib/roles';
import { api } from './client';
import { playerDashboard } from './dashboard';
import type {
  AdminOverview,
  AppNotification,
  Booking,
  BookingList,
  BookingStatus,
  CourtAvailability,
  DeviceSession,
  Facility,
  FacilityDetail,
  MatchDetail,
  MatchSummary,
  NotificationPreferences,
  OwnerDashboard,
  Paginated,
  RoleName,
  Sport,
  UserProfile,
  Wallet,
} from './types';

const nextPage = (last: Paginated<unknown>) => (last.page < last.totalPages ? last.page + 1 : undefined);

// ------------------------------------------------------------------ home
export const usePlayerDashboard = (playerId: string) => useQuery({ queryKey: ['dashboard', 'player', playerId], queryFn: ({ signal }) => playerDashboard(playerId, signal), enabled: !!playerId });
export const useOwnerDashboard = () => useQuery({ queryKey: ['dashboard', 'owner'], queryFn: ({ signal }) => api.get<OwnerDashboard>('/owner/dashboard', { signal }) });
export const useAdminOverview = () => useQuery({ queryKey: ['dashboard', 'admin'], queryFn: ({ signal }) => api.get<AdminOverview>('/admin/overview', { signal }) });

// ------------------------------------------------------------------ venues
export const useSports = () => useQuery({ queryKey: ['sports'], queryFn: ({ signal }) => api.get<Sport[]>('/sports', { signal }), staleTime: 60 * 60_000 });

export const useFacilities = (search: string, sportId: string) =>
  useInfiniteQuery({
    queryKey: ['facilities', search, sportId],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<Facility>>('/facilities', { params: { search, sport_id: sportId, page: pageParam, page_size: 10 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

export const useFacility = (id: string) => useQuery({ queryKey: ['facility', id], queryFn: ({ signal }) => api.get<FacilityDetail>(`/facilities/${encodeURIComponent(id)}`, { signal }) });

export const useAvailability = (id: string, date: string) =>
  useQuery({
    queryKey: ['availability', id, date],
    queryFn: ({ signal }) => api.get<CourtAvailability[]>(`/facilities/${encodeURIComponent(id)}/availability`, { params: { date }, signal }),
    staleTime: 0,
  });

// ------------------------------------------------------------------ bookings
export const useMyBookings = (enabled: boolean) => useQuery({ queryKey: ['bookings', 'mine'], queryFn: ({ signal }) => api.get<Booking[]>('/bookings/mine', { signal }), enabled });

export const useVenueBookings = (status: BookingStatus | 'all', enabled: boolean) =>
  useInfiniteQuery({
    queryKey: ['bookings', 'venue', status],
    queryFn: ({ pageParam, signal }) => api.get<BookingList>('/bookings', { params: { status, page: pageParam, page_size: 20 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
    enabled,
  });

export const useBooking = (id: string) => useQuery({ queryKey: ['booking', id], queryFn: ({ signal }) => api.get<Booking>(`/bookings/${encodeURIComponent(id)}`, { signal }) });

// ------------------------------------------------------------------ matches
export const useMatches = (scope: 'find' | 'mine') =>
  useInfiniteQuery({
    queryKey: ['matches', scope],
    queryFn: ({ pageParam, signal }) => api.get<Paginated<MatchSummary>>('/matches', { params: { scope, page: pageParam, pageSize: 10 }, signal }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

export const useMatch = (id: string) => useQuery({ queryKey: ['match', id], queryFn: ({ signal }) => api.get<MatchDetail>(`/matches/${encodeURIComponent(id)}`, { signal }) });

function useMatchChange<Args>(change: (args: Args) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "this match is full" means what is on screen is out of date.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['match'] });
      void client.invalidateQueries({ queryKey: ['matches'] });
      void client.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}
export const useJoinMatch = () => useMatchChange((matchId: string) => api.post(`/matches/${encodeURIComponent(matchId)}/requests`));
export const useWithdrawRequest = () => useMatchChange((requestId: string) => api.delete(`/matches/requests/${encodeURIComponent(requestId)}`));

// ------------------------------------------------------------------ notifications
export const useNotifications = () =>
  useQuery({ queryKey: ['notifications'], queryFn: ({ signal }) => api.get<AppNotification[]>('/notifications', { signal }), refetchInterval: 60_000 });

export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') => api.patch(id === 'all' ? '/notifications/read-all' : `/notifications/${encodeURIComponent(id)}/read`),
    onMutate: async (id) => {
      await client.cancelQueries({ queryKey: ['notifications'] });
      client.setQueryData<AppNotification[]>(['notifications'], (list) => list?.map((n) => (id === 'all' || n.id === id ? { ...n, read: true } : n)));
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export const usePreferences = () =>
  useQuery({ queryKey: ['preferences'], queryFn: ({ signal }) => api.get<NotificationPreferences>('/users/me/notification-preferences', { signal }) });
export function useSavePreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (next: NotificationPreferences) => api.put<NotificationPreferences>('/users/me/notification-preferences', next),
    onMutate: async (next) => {
      await client.cancelQueries({ queryKey: ['preferences'] });
      const previous = client.getQueryData<NotificationPreferences>(['preferences']);
      client.setQueryData(['preferences'], next);
      return { previous };
    },
    onError: (_error, _next, context) => client.setQueryData(['preferences'], context?.previous),
    onSuccess: (saved) => client.setQueryData(['preferences'], saved),
  });
}

// ------------------------------------------------------------------ account
export const useWallet = () => useQuery({ queryKey: ['wallet'], queryFn: ({ signal }) => api.get<Wallet>('/wallet', { signal }) });
export const useProfile = () => useQuery({ queryKey: ['profile'], queryFn: ({ signal }) => api.get<UserProfile>('/users/me', { signal }) });
export const useDevices = () => useQuery({ queryKey: ['devices'], queryFn: ({ signal }) => api.get<DeviceSession[]>('/auth/sessions', { signal }) });
export function useRevokeDevice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'others') => (id === 'others' ? api.post('/auth/sessions/revoke-others') : api.delete(`/auth/sessions/${encodeURIComponent(id)}`)),
    onSettled: () => client.invalidateQueries({ queryKey: ['devices'] }),
  });
}

/** Staff have no dashboard of their own: their home is the venue's bookings. */
export const homeFor = (role: RoleName) => (isPlayer(role) ? 'player' : role === 'ground_owner' ? 'owner' : role === 'facility_staff' ? 'staff' : 'admin');
