// Core entity types mirroring the PostgreSQL/Supabase schema.
// The frontend never talks to the DB directly — these types describe
// the shape of data returned by the backend REST API.

export type UUID = string;
export type ISODateTime = string;

export type RoleName = 'ground_owner' | 'player' | 'team_captain' | 'admin' | 'facility_staff';

export interface Role {
  id: UUID;
  name: RoleName;
}

export interface User {
  id: UUID;
  full_name: string;
  email: string;
  phone?: string;
  avatar_url?: string;
  created_at: ISODateTime;
}

export interface UserRole {
  id: UUID;
  user_id: UUID;
  role_id: UUID;
}

export interface Sport {
  id: UUID;
  name: string;
  icon?: string;
}

export type GroundStatus = 'active' | 'temporarily_closed' | 'inactive';

export interface Ground {
  id: UUID;
  owner_id: UUID;
  name: string;
  description?: string;
  address: string;
  city: string;
  latitude?: number;
  longitude?: number;
  status: GroundStatus;
  cover_image_url?: string;
  created_at: ISODateTime;
}

export interface GroundSport {
  id: UUID;
  ground_id: UUID;
  sport_id: UUID;
}

export type CourtStatus = 'active' | 'maintenance' | 'inactive';

export interface Court {
  id: UUID;
  ground_id: UUID;
  sport_id: UUID;
  name: string;
  surface_type?: string; // e.g. "Synthetic Turf", "Hardcourt" — used as "Court Type"
  is_indoor: boolean;
  description?: string;
  capacity?: number;
  status: CourtStatus;
  base_price_per_hour: number;
  created_at: ISODateTime;
}

export type SlotStatus = 'available' | 'booked' | 'blocked';

export interface Slot {
  id: UUID;
  court_id: UUID;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  price: number;
  status: SlotStatus;
  /** Set when a peak / off-peak pricing rule changed the price: the normal price and the rule. */
  base_price?: number;
  pricing_rule?: { id: string; name: string };
}

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'completed'
  | 'cancelled';

export interface Booking {
  id: UUID;
  slot_id: UUID;
  court_id: UUID;
  ground_id: UUID;
  player_id: UUID;
  player_name: string;
  status: BookingStatus;
  total_amount: number;
  created_at: ISODateTime;
  booking_date: string;
  start_time: string;
  end_time: string;
}

/** 'void': the booking was cancelled before anything was paid, so no payment is expected any more. */
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'void';
export type PaymentMethod = 'card' | 'bank_transfer' | 'wallet' | 'cash';

export interface Payment {
  id: UUID;
  booking_id: UUID;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  transaction_ref?: string;
  created_at: ISODateTime;
}

export interface Match {
  id: UUID;
  booking_id: UUID;
  sport_id: UUID;
  title: string;
  max_players: number;
  created_at: ISODateTime;
}

export interface MatchPlayer {
  id: UUID;
  match_id: UUID;
  player_id: UUID;
  joined_at: ISODateTime;
}

export type JoinRequestStatus = 'pending' | 'accepted' | 'rejected';

export interface JoinRequest {
  id: UUID;
  match_id: UUID;
  player_id: UUID;
  status: JoinRequestStatus;
  created_at: ISODateTime;
}

export interface Team {
  id: UUID;
  name: string;
  captain_id: UUID;
  created_at: ISODateTime;
}

export interface TeamMember {
  id: UUID;
  team_id: UUID;
  player_id: UUID;
}

export interface Attendance {
  id: UUID;
  match_id: UUID;
  player_id: UUID;
  attended: boolean;
}

export type NotificationType =
  | 'booking'
  | 'payment'
  | 'system'
  | 'review';

export interface AppNotification {
  id: UUID;
  user_id: UUID;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  created_at: ISODateTime;
}

export interface GroundReview {
  id: UUID;
  ground_id: UUID;
  player_id: UUID;
  rating: number;
  comment?: string;
  created_at: ISODateTime;
}

export interface PlayerReview {
  id: UUID;
  player_id: UUID;
  reviewer_id: UUID;
  rating: number;
  comment?: string;
  created_at: ISODateTime;
}

export interface Tournament {
  id: UUID;
  ground_id: UUID;
  name: string;
  sport_id: UUID;
  start_date: string;
  end_date: string;
  created_at: ISODateTime;
}
