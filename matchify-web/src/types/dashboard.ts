import type { LucideIcon } from 'lucide-react';
import type { BookingStatus } from './entities';

export interface DashboardStat {
  id: string;
  label: string;
  value: string;
  change?: {
    value: string;
    direction: 'up' | 'down';
  };
  helperText?: string;
  icon: LucideIcon;
}

export interface RevenuePoint {
  date: string; // e.g. "Mon"
  revenue: number; // PKR
}

export type BookingTrendRange = '7d' | '30d' | '3m';

export interface BookingTrendPoint {
  label: string; // x-axis label, granularity depends on range
  bookings: number;
}

export interface TodaysBooking {
  id: string;
  time: string;
  customerName: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  amount: number; // PKR
  status: BookingStatus;
}

export type ActivityType =
  | 'booking_created'
  | 'booking_confirmed'
  | 'payment_received'
  | 'payment_refunded'
  | 'booking_cancelled'
  | 'review_received'
  | 'slot_created';

export interface ActivityItem {
  id: string;
  type: ActivityType;
  description: string;
  timestamp: string; // ISO string, rendered as relative time
}

export interface QuickAction {
  id: string;
  label: string;
  icon: LucideIcon;
  path: string;
}

/** Everything the owner dashboard shows, in one payload (mirrors a single `GET /owner/dashboard` call). */
export interface OwnerDashboardStats {
  revenueToday: number; // PKR, paid bookings for today's sessions
  revenueYesterday: number;
  bookingsToday: number; // not cancelled
  bookingsYesterday: number;
  availableSlotsToday: number; // still open and not yet started
  bookedSlotsToday: number;
  bookableSlotsToday: number; // booked + still open (blocked excluded)
  occupancyToday: number; // % of today's bookable slots that are booked
  pendingRequests: number; // bookings waiting for the owner to confirm
}

export interface OwnerDashboardData {
  stats: OwnerDashboardStats;
  revenue: RevenuePoint[];
  bookingTrend: Record<BookingTrendRange, BookingTrendPoint[]>;
  todaysBookings: { total: number; remaining: number; items: TodaysBooking[] };
  recentActivity: ActivityItem[];
}
