import {
  CalendarCheck,
  CalendarPlus,
  CreditCard,
  CalendarX,
  RotateCcw,
  Star,
  LandPlot,
  Building2,
  Plus,
  Eye,
  CalendarRange,
  Clock,
} from 'lucide-react';
import type { ActivityItem, QuickAction } from '@/types';

// Presentation config only. All dashboard *numbers* come from dashboardService.

export const activityIcons: Record<ActivityItem['type'], typeof CalendarPlus> = {
  booking_created: CalendarPlus,
  booking_confirmed: CalendarCheck,
  payment_received: CreditCard,
  payment_refunded: RotateCcw,
  booking_cancelled: CalendarX,
  review_received: Star,
  slot_created: LandPlot,
};

/** Front-desk staff work the day's schedule and bookings. */
export const staffQuickActions: QuickAction[] = [
  { id: 'open_schedule', label: 'Open Schedule', icon: CalendarRange, path: '/schedule' },
  { id: 'pending', label: 'Pending Requests', icon: Clock, path: '/bookings?status=pending' },
  { id: 'view_bookings', label: 'View Bookings', icon: Eye, path: '/bookings' },
];

export const quickActions: QuickAction[] = [
  { id: 'add_facility', label: 'Add Facility', icon: Building2, path: '/facilities' },
  { id: 'add_court', label: 'Add Court', icon: LandPlot, path: '/courts' },
  { id: 'create_slots', label: 'Create Slots', icon: Plus, path: '/slots' },
  { id: 'view_bookings', label: 'View Bookings', icon: Eye, path: '/bookings' },
];
