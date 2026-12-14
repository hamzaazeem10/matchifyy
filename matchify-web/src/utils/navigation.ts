import {
  SlidersHorizontal,
  CalendarRange,
  LayoutDashboard,
  Building2,
  LandPlot,
  CalendarClock,
  CalendarCheck,
  Wallet,
  BarChart3,
  Bell,
  Settings,
  Compass,
  MapPinned,
  Users,
  Shield,
  Trophy,
  UserCog,
  Star,
  PiggyBank,
  FileBarChart,
  BadgePercent,
  IdCard,
  Swords,
  LifeBuoy,
  BrainCircuit,
  Sparkles,
  CalendarDays,
  Contact,
  History,
  Lightbulb,
  Megaphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { RoleName } from '@/types';

export interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
}

export interface NavSection {
  title?: string;
  items: NavItem[];
}

const dashboard: NavItem = { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard };

const howAiWorks: NavItem = { label: 'How the AI works', path: '/how-ai-works', icon: Lightbulb };

const playerMoreSection: NavSection = {
  title: 'Community',
  items: [
    { label: 'Events', path: '/events', icon: CalendarDays },
    { label: 'Players', path: '/players', icon: Contact },
    { label: 'History', path: '/history', icon: History },
    howAiWorks,
  ],
};

const systemSection: NavSection = {
  title: 'System',
  items: [
    { label: 'Notifications', path: '/notifications', icon: Bell },
    { label: 'Settings', path: '/settings', icon: Settings },
  ],
};

const ownerManageSection: NavSection = {
  title: 'Manage',
  items: [
    { label: 'Facilities', path: '/facilities', icon: Building2 },
    { label: 'Courts', path: '/courts', icon: LandPlot },
    { label: 'Schedule', path: '/schedule', icon: CalendarRange },
    { label: 'Slots', path: '/slots', icon: CalendarClock },
    { label: 'Bookings', path: '/bookings', icon: CalendarCheck },
    { label: 'Tournaments', path: '/tournaments', icon: Trophy },
    { label: 'Payments', path: '/payments', icon: Wallet },
    { label: 'Wallet', path: '/wallet', icon: PiggyBank },
    { label: 'Pricing', path: '/pricing', icon: BadgePercent },
    { label: 'Staff', path: '/staff', icon: IdCard },
    { label: 'Adverts', path: '/adverts', icon: Megaphone },
  ],
};

const ownerInsightsSection: NavSection = {
  title: 'Insights',
  items: [
    { label: 'Analytics', path: '/analytics', icon: BarChart3 },
    { label: 'Reports', path: '/reports', icon: FileBarChart },
    howAiWorks,
  ],
};

const staffSection: NavSection = {
  title: 'Front desk',
  items: [
    { label: 'Schedule', path: '/schedule', icon: CalendarRange },
    { label: 'Bookings', path: '/bookings', icon: CalendarCheck },
  ],
};

const adminManageSection: NavSection = {
  title: 'Manage',
  items: [
    { label: 'Users', path: '/admin/users', icon: UserCog },
    { label: 'Facilities', path: '/admin/facilities', icon: Building2 },
    { label: 'Reviews', path: '/admin/reviews', icon: Star },
    { label: 'Adverts', path: '/admin/adverts', icon: Megaphone },
    { label: 'Support', path: '/support', icon: LifeBuoy },
    { label: 'Policies', path: '/admin/policies', icon: SlidersHorizontal },
  ],
};

const adminInsightsSection: NavSection = {
  title: 'Insights',
  items: [
    { label: 'Analytics', path: '/analytics', icon: BarChart3 },
    { label: 'Reports', path: '/reports', icon: FileBarChart },
    { label: 'AI', path: '/admin/ai', icon: BrainCircuit },
    howAiWorks,
  ],
};

/**
 * Navigation per role. Only routes that exist are listed — new modules add
 * their entries here as they are built, so nobody ever sees a dead link.
 */
export function getNavSections(role: RoleName): NavSection[] {
  switch (role) {
    case 'ground_owner':
      return [{ items: [dashboard] }, ownerManageSection, ownerInsightsSection, systemSection];
    case 'facility_staff':
      return [{ items: [dashboard] }, staffSection, systemSection];
    case 'player':
    case 'team_captain':
      return [{ items: [dashboard, { label: 'Discover', path: '/discover', icon: Compass }, { label: 'For you', path: '/recommendations', icon: Sparkles }, { label: 'Explore', path: '/explore', icon: MapPinned }, { label: 'Matches', path: '/matches', icon: Users }, { label: 'Teams', path: '/teams', icon: Shield }, { label: 'Rivals', path: '/rivals', icon: Swords }, { label: 'Tournaments', path: '/tournaments', icon: Trophy }, { label: 'My bookings', path: '/my-bookings', icon: CalendarCheck }, { label: 'Wallet', path: '/wallet', icon: PiggyBank }] }, playerMoreSection, systemSection];
    case 'admin':
      return [{ items: [dashboard] }, adminManageSection, adminInsightsSection, systemSection];
    default:
      return [{ items: [dashboard] }, systemSection];
  }
}
