// The API's shapes, as in matchify-web/src/types. Only what the app uses.

export type RoleName = 'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin';

export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  role: RoleName;
  email_verified?: boolean;
  avatar_url?: string;
  /** Signs in with Google and has never set a password. */
  google_only?: boolean;
  /** Admins only: the main admin adds and removes the junior ones. */
  admin_level?: 'main' | 'junior';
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

export type Lighting = 'none' | 'partial' | 'full';
/** Lighting, parking and equipment (6.2). Optional: an older server doesn't send them. */
export interface VenueDetails {
  lighting?: Lighting;
  parkingAvailable?: boolean;
  parkingSpaces?: number | null;
  equipment?: { name: string; quantity: number }[];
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
  /** Only when the search had a location. */
  distanceKm?: number;
}

/** A venue on the map. */
export interface MapPin {
  id: string;
  name: string;
  area: string;
  region: string;
  lat: number;
  lng: number;
  sports: string[];
  startingPricePerHour: number;
  rating: number;
  reviewsCount: number;
  distanceKm?: number;
  nextSlot?: NextSlot;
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

export interface FacilityDetail extends Facility, VenueDetails {
  description?: string;
  phone: string;
  openingHours: string;
  rules: { autoConfirm: boolean; requireAdvancePayment: boolean; freeCancellationHours: number; advanceBookingDays: number };
  courts: FacilityCourt[];
  reviews: { id: string; playerName: string; rating: number; comment: string; createdAt: string }[];
  /** Players who finished a booking here and haven't reviewed it yet may write a review. */
  canReview?: { allowed: boolean; reason?: string };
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
  /** Whether the player turned up: recorded by the venue once the session has started. */
  attendance?: 'present' | 'absent' | 'upcoming' | 'not_marked';
  /** The tracker and the check-in, worked out by the API (docs/BOOKING_TRACKING_API.md). */
  lifecycle?: BookingLifecycle;
  checkIn?: BookingCheckIn;
}

export interface LifecycleStep {
  key: 'placed' | 'confirmed' | 'awaiting_check_in' | 'checked_in' | 'completed';
  label: string;
  state: 'done' | 'current' | 'upcoming' | 'skipped';
  at: string | null;
}
export interface BookingLifecycle {
  stage: LifecycleStep['key'] | 'rejected' | 'cancelled' | 'expired' | 'no_show';
  label: string;
  /** One sentence for whoever asked: what to do, or what it waits for. */
  detail: string;
  /** Nothing can change any more. */
  final: boolean;
  steps: LifecycleStep[];
  /** How the booking left the usual path, if it did. */
  exception: { key: string; label: string; at: string | null; by: string | null; reason: string | null } | null;
}
export interface BookingCheckIn {
  state: 'awaiting_confirmation' | 'not_open' | 'open' | 'verified' | 'closed';
  opensAt: string;
  closesAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** Only the player who booked ever receives it. */
  code?: string;
  /** For the venue: wrong codes left before a short lock. */
  attemptsLeft?: number;
  lockedUntil?: string | null;
}

/** How a player books: from the wallet, cash at the venue, or a bank transfer the venue confirms. */
export type PaymentMethod = 'wallet' | 'cash' | 'bank_transfer';

export interface CreatedBooking {
  booking: Booking;
  outcome: 'confirmed' | 'awaiting_owner' | 'awaiting_payment';
}

/** Whether a player may cancel now under the venue's policy, and how much comes back. */
export interface CancellationPreview {
  allowed: boolean;
  refundPercent: number;
  refundAmount: number;
  reason: 'free' | 'partial' | 'cutoff_passed' | 'no_free_cancellation' | 'started' | 'not_cancellable';
  amount: number;
  freeUntil: string | null;
}

/** A facility as the admin's approval queue lists it. */
export interface AdminFacility {
  id: string;
  name: string;
  ownerName: string;
  city: string;
  approval: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  courtsCount: number;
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

export type PlayerAttendance = 'present' | 'absent' | 'not_marked';

export interface MatchDetail extends MatchSummary {
  description?: string;
  organizerId?: string;
  bookingId?: string;
  players: { playerId: string; name: string; isOrganizer: boolean; attendance?: PlayerAttendance }[];
  /** The organizer sees every request; everyone else gets an empty list. */
  requests?: { id: string; playerId: string; playerName: string; status: 'pending' | 'accepted' | 'rejected'; createdAt: string }[];
  /** The organizer sees who they invited. */
  invitations?: { id: string; playerId: string; playerName: string; status: 'pending' | 'accepted' | 'declined'; createdAt: string }[];
  myRequestId?: string;
  /** An invitation from the organizer waiting for the signed-in player's answer. */
  myInvitationId?: string;
  /** The organizer can mark who turned up, once the match has been played. */
  canMarkAttendance?: boolean;
  statusNote?: string;
}

export interface PlayerDashboard {
  stats: { totalBookings: number; upcomingMatches: number; gamesPlayed: number; teams: number };
  upcomingBooking: Booking | null;
  upcomingMatch: MatchSummary | null;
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
  /** Demo money is switched on: top-ups are simulated. */
  demoMoney?: boolean;
  recent: { id: string; type: string; description?: string; amount: number; createdAt: string }[];
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: RoleName;
  /** YYYY-MM-DD, optional; only its owner sees it. */
  dateOfBirth?: string | null;
}

export interface DeviceSession {
  id: string;
  device: string;
  location: string;
  lastActiveAt: string;
  current: boolean;
}
