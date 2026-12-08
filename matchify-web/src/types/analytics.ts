export type RangePreset = 'today' | 'last7' | 'week' | 'month' | 'custom';

export interface AnalyticsQuery {
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
  facilityId?: string;
  sportId?: string;
  courtId?: string;
}

export interface AnalyticsFilterState {
  preset: RangePreset;
  customFrom: string;
  customTo: string;
  facilityId: string;
  sportId: string;
  courtId: string;
}

export interface AnalyticsKpis {
  totalBookings: number; // every booking in the period, including cancelled
  revenue: number; // PKR, paid payments only
  utilization: number; // % of bookable hours that were booked (0-100, one decimal)
  bookedHours: number;
  availableHours: number; // bookable hours, i.e. booked + still open (blocked hours excluded)
  cancellationRate: number; // % of total bookings (0-100, one decimal)
  activePlayers: number;
}

export interface TrendPoint {
  date: string;
  label: string;
  bookings: number; // not cancelled
  cancelled: number;
  revenue: number;
}

export interface HourPoint {
  hour: number;
  label: string;
  bookings: number;
}

export interface DayPoint {
  day: string;
  bookings: number;
}

export interface CourtPerformance {
  courtId: string;
  name: string;
  facilityName: string;
  sportName: string;
  bookings: number; // not cancelled
  revenue: number;
  utilization: number;
  bookedHours: number;
  availableHours: number;
}

export interface SportPerformance {
  sportId: string;
  name: string;
  bookings: number;
  revenue: number;
  share: number; // % of bookings
}

export interface TopPlayer {
  playerId: string;
  name: string;
  bookings: number;
  spent: number;
}

export interface AnalyticsReport {
  range: { from: string; to: string; days: number };
  kpis: AnalyticsKpis;
  statusBreakdown: { pending: number; confirmed: number; completed: number; cancelled: number };
  trend: TrendPoint[];
  peakHours: HourPoint[];
  peakDays: DayPoint[];
  courts: CourtPerformance[];
  sports: SportPerformance[];
  customers: { newPlayers: number; returningPlayers: number; topPlayers: TopPlayer[] };
  highlights: {
    busiestHour?: string;
    busiestDay?: string;
    topCourt?: string;
    topSport?: string;
  };
  /** Admins only: sign-ups and sign-ins over the period. */
  userActivity?: UserActivity;
}

export interface UserActivity {
  newUsers: number;
  activeUsers: number;
  signIns: number;
  newUsersByRole: Partial<Record<'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin', number>>;
  trend: { date: string; label: string; signups: number; signIns: number }[];
}
