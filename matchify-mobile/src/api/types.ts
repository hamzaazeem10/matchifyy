// The API's shapes, as in matchify-web/src/types. Only what the app uses.

export type RoleName = 'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin';

export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  role: RoleName;
  email_verified?: boolean;
  avatar_url?: string;
}

/** What sign-in, sign-up and refresh answer to the app. */
export interface AuthSession {
  token: string;
  refresh_token: string;
  user: AuthUser;
}

export interface Paginated<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Sport {
  id: string;
  name: string;
}

export interface NextSlot {
  date: string;
  startTime: string;
  endTime: string;
  courtName: string;
}

export interface Facility {
  id: string;
  name: string;
  address: string;
  area: string;
  region: string;
  rating: number;
  reviewsCount: number;
  sports: Sport[];
  courtsCount: number;
  startingPricePerHour: number;
  openSlotsToday: number;
  nextSlot?: NextSlot;
  latitude?: number;
  longitude?: number;
  amenities?: string[];
}

export interface FacilityCourt {
  id: string;
  name: string;
  sport: Sport;
  surface?: string;
  isIndoor: boolean;
  capacity?: number;
  pricePerHour: number;
}

export interface FacilityDetail extends Facility {
  description?: string;
  phone: string;
  openingHours: string;
  rules: { autoConfirm: boolean; requireAdvancePayment: boolean; freeCancellationHours: number; advanceBookingDays: number };
  courts: FacilityCourt[];
  reviews: { id: string; playerName: string; rating: number; comment: string; createdAt: string }[];
}

export interface CourtAvailability {
  courtId: string;
  slots: { id: string; startTime: string; endTime: string; price: number }[];
}

export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'void';

export interface Booking {
  id: string;
  reference: string;
  status: BookingStatus;
  total_amount: number;
  booking_date: string;
  start_time: string;
  end_time: string;
  player_name: string;
  playerPhone: string;
  ground_id: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  payment: { status: PaymentStatus; method: string; amount: number };
  cancellationReason?: string;
}

export interface BookingList extends Paginated<Booking> {
  counts: Record<BookingStatus | 'all', number>;
}

export interface MatchSummary {
  id: string;
  title: string;
  sportName: string;
  facilityName: string;
  area: string;
  region: string;
  courtName: string;
  date: string;
  startTime: string;
  endTime: string;
  organizerName: string;
  skillLevel: string;
  maxPlayers: number;
  playersCount: number;
  spotsLeft: number;
  lifecycle: 'scheduled' | 'completed' | 'cancelled';
  relation: 'organizer' | 'player' | 'requested' | 'none';
}

export interface MatchDetail extends MatchSummary {
  description?: string;
  players: { playerId: string; name: string; isOrganizer: boolean }[];
  myRequestId?: string;
  statusNote?: string;
}

export interface PlayerDashboard {
  stats: { totalBookings: number; upcomingMatches: number; gamesPlayed: number; amountSpent: number; teams: number; winRate: number };
  upcomingBooking: {
    id: string;
    facilityName: string;
    courtName: string;
    sportName: string;
    date: string;
    startTime: string;
    endTime: string;
    price: number;
    status: BookingStatus;
  } | null;
  upcomingMatch: { id: string; sportName: string; facilityName: string; date: string; startTime: string; playersJoined: number; playersRequired: number } | null;
}

export interface OwnerDashboard {
  stats: { revenueToday: number; bookingsToday: number; availableSlotsToday: number; occupancyToday: number; pendingRequests: number };
  todaysBookings: {
    total: number;
    remaining: number;
    items: { id: string; time: string; customerName: string; facilityName: string; courtName: string; sportName: string; amount: number; status: BookingStatus }[];
  };
}

export interface AdminOverview {
  stats: { totalUsers: number; totalFacilities: number; bookingsThisMonth: number; platformRevenue: number; activeMatches: number; pendingFacilities?: number };
  pendingFacilities: { id: string; name: string; ownerName: string; city: string; submittedAt: string }[];
}

export type NotificationCategory = 'booking' | 'payment' | 'match' | 'tournament' | 'join_request' | 'suggestion' | 'system';

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  actionPath?: string;
}

export interface NotificationPreferences {
  categories: Record<NotificationCategory, { email: boolean; inApp: boolean }>;
  promotionsEmail: boolean;
}

export interface Wallet {
  balance: number;
  recent: { id: string; type: string; description?: string; amount: number; createdAt: string }[];
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: RoleName;
}

export interface DeviceSession {
  id: string;
  device: string;
  location: string;
  lastActiveAt: string;
  current: boolean;
}
