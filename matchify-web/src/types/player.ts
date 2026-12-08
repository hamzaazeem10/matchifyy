import type { BookingStatus, PaymentStatus } from './entities';

export interface PlayerStats {
  totalBookings: number;
  upcomingMatches: number;
  gamesPlayed: number;
  amountSpent: number; // PKR
  teams: number;
  winRate: number; // 0-100
}

export interface PlayerUpcomingBooking {
  id: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string;
  price: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
}

export interface PlayerUpcomingMatch {
  id: string;
  sportName: string;
  facilityName: string;
  courtName: string;
  date: string;
  startTime: string;
  skillLevel: 'Beginner' | 'Intermediate' | 'Advanced';
  playersJoined: number;
  playersRequired: number;
  organizer: string;
}

export type PlayerActivityType =
  | 'booking_confirmed'
  | 'payment_completed'
  | 'match_joined'
  | 'review_submitted'
  | 'team_invitation';

export interface PlayerActivityItem {
  id: string;
  type: PlayerActivityType;
  description: string;
  timestamp: string;
}

export interface PlayerPerformancePoint {
  month: string;
  games: number;
  spent: number;
}

export interface PlayerDashboardData {
  stats: PlayerStats;
  upcomingBooking: PlayerUpcomingBooking | null;
  upcomingMatch: PlayerUpcomingMatch | null;
  activity: PlayerActivityItem[];
  performance: PlayerPerformancePoint[];
}
