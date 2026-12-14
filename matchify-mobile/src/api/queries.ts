import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isPlayer } from '@/lib/roles';
import { api } from './client';
import { playerDashboard } from './dashboard';
import { uuid } from '@/lib/ids';
import type {
  AdminFacility,
  AdminOverview,
  CancellationPreview,
  CreatedBooking,
  PaymentMethod,
  AppNotification,
  Booking,
  BookingList,
  BookingStatus,
  CourtAvailability,
  DeviceSession,
  Facility,
  FacilityDetail,
  MapPin,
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

/** Venues players can book. With `near`, only those within the radius, closest first (3.4). */
export const useFacilities = (search: string, sportId: string, near?: { lat: number; lng: number; radiusKm: number } | null) =>
  useInfiniteQuery({
    queryKey: ['facilities', search, sportId, near ?? null],
    queryFn: ({ pageParam, signal }) =>
      api.get<Paginated<Facility>>('/facilities', {
        params: {
          search,
          sport_id: sportId,
          ...(near ? { lat: near.lat, lng: near.lng, max_distance_km: near.radiusKm, sort: 'distance' } : {}),
          page: pageParam,
          page_size: 10,
        },
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    placeholderData: keepPreviousData,
  });

/** Venues on the map. An area the person searched takes the place of the distance around them. */
export const useMapPins = ({ search, sport, origin, radiusKm, area }: { search: string; sport: string; origin: { lat: number; lng: number } | null; radiusKm: number | null; area: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null }) =>
  useQuery({
    queryKey: ['facilities', 'map', search, sport, origin, radiusKm, area],
    queryFn: ({ signal }) =>
      api.get<{ pins: MapPin[]; withoutLocation: number }>('/facilities/map', {
        params: {
          search,
          sport_id: sport,
          ...(origin ? { lat: origin.lat, lng: origin.lng } : {}),
          ...(area ? { min_lat: area.minLat, max_lat: area.maxLat, min_lng: area.minLng, max_lng: area.maxLng } : origin && radiusKm ? { max_distance_km: radiusKm } : {}),
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  });

/** "Near you": bookable venues around the player, ranked for them when the AI service answers, otherwise by rating and distance (3.5). */
export const useNearby = (coords: { lat: number; lng: number } | null) =>
  useQuery({
    queryKey: ['facilities', 'nearby', coords],
    queryFn: ({ signal }) => api.get<{ source: 'ai' | 'fallback'; radiusKm: number; data: Facility[] }>('/facilities/nearby', { params: { lat: coords!.lat, lng: coords!.lng, limit: 5 }, signal }),
    enabled: !!coords,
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

/** Looked up again every half minute while it can still change, so a check-in at the desk shows on the player's phone. */
export const useBooking = (id: string) =>
  useQuery({
    queryKey: ['booking', id],
    queryFn: ({ signal }) => api.get<Booking>(`/bookings/${encodeURIComponent(id)}`, { signal }),
    refetchInterval: (query) => (query.state.data?.lifecycle && !query.state.data.lifecycle.final ? 30_000 : false),
  });

/** Everything a booking change can affect: lists, the booking itself, the home screens, the wallet and the free times. */
function useBookingChange<Args, Result>(change: (args: Args) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    // Also after a refusal: "just booked by someone else" means what is on screen is out of date.
    onSettled: () => {
      for (const key of ['bookings', 'booking', 'dashboard', 'wallet', 'availability']) void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

/** A player books a free slot. One key per attempt: a retry of the same tap never books twice. */
export const useCreateBooking = () =>
  useBookingChange(({ slotId, method, key }: { slotId: string; method: PaymentMethod; key: string }) =>
    api.post<CreatedBooking>('/bookings', { slot_id: slotId, payment_method: method, idempotency_key: key }),
  );
export const newBookingKey = () => uuid();

export const useCancellationPreview = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ['booking', id, 'cancellation'], queryFn: ({ signal }) => api.get<CancellationPreview>(`/bookings/${encodeURIComponent(id)}/cancellation-preview`, { signal }), enabled, staleTime: 0 });

export const useCancelBooking = () => useBookingChange(({ id, reason }: { id: string; reason?: string }) => api.patch<Booking>(`/bookings/${encodeURIComponent(id)}/cancel`, reason ? { reason } : {}));
export const useConfirmBooking = () => useBookingChange((id: string) => api.patch<Booking>(`/bookings/${encodeURIComponent(id)}/confirm`));
export const useMarkPaid = () => useBookingChange((id: string) => api.post<Booking>(`/bookings/${encodeURIComponent(id)}/mark-paid`));
/** The venue enters the code the player shows. */
export const useCheckIn = () => useBookingChange(({ id, token }: { id: string; token: string }) => api.post<Booking>(`/bookings/${encodeURIComponent(id)}/check-in`, { token }));
export const useMarkAttendance = () =>
  useBookingChange(({ id, status }: { id: string; status: 'present' | 'absent' }) => api.put<Booking>(`/bookings/${encodeURIComponent(id)}/attendance`, { status }));

// ------------------------------------------------------------------ admin
export function useReviewFacility() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: 'approved' | 'rejected'; reason?: string }) =>
      api.patch<AdminFacility>(`/admin/facilities/${encodeURIComponent(id)}/review`, { decision, ...(reason ? { reason } : {}) }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['admin'] });
      void client.invalidateQueries({ queryKey: ['dashboard', 'admin'] });
    },
  });
}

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
export function useTopUp() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ amount, key }: { amount: number; key: string }) => api.post<{ balance: number }>('/wallet/topup', { amount, idempotency_key: key }),
    onSettled: () => client.invalidateQueries({ queryKey: ['wallet'] }),
  });
}
/** An owner takes money out (demo money, so no bank is contacted). The same key is the same withdrawal. */
export function usePayout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ amount, key }: { amount: number; key: string }) => api.post<{ balance: number }>('/wallet/payout', { amount, idempotency_key: key }),
    onSettled: () => client.invalidateQueries({ queryKey: ['wallet'] }),
  });
}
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
