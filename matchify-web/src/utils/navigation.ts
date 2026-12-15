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
  ShieldCheck,
  Trophy,
  UserCog,
  Star,
  FileBarChart,
  BadgePercent,
  IdCard,
  Swords,
  LifeBuoy,
  BrainCircuit,
  Sparkles,
  CalendarDays,
  Contact,
  ClipboardList,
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

const discover: NavItem = { label: 'Discover', path: '/discover', icon: Compass };
const forYou: NavItem = { label: 'For you', path: '/recommendations', icon: Sparkles };
const explore: NavItem = { label: 'Explore', path: '/explore', icon: MapPinned };
const matches: NavItem = { label: 'Matches', path: '/matches', icon: Users };
const teams: NavItem = { label: 'Teams', path: '/teams', icon: Shield };
const rivals: NavItem = { label: 'Rivals', path: '/rivals', icon: Swords };
const tournaments: NavItem = { label: 'Tournaments', path: '/tournaments', icon: Trophy };
const myBookings: NavItem = { label: 'My bookings', path: '/my-bookings', icon: CalendarCheck };

const howAiWorks: NavItem = { label: 'How the AI works', path: '/how-ai-works', icon: Lightbulb };

const playerMoreSection: NavSection = {
  title: 'Community',
  items: [
    { label: 'Events', path: '/events', icon: CalendarDays },
    { label: 'Players', path: '/players', icon: Contact },
    { label: 'History', path: '/history', icon: History },
    { label: 'Scoring', path: '/scoring', icon: ClipboardList },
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
    { label: 'My facilities', path: '/facilities', icon: Building2 },
    { label: 'Courts', path: '/courts', icon: LandPlot },
    { label: 'Schedule', path: '/schedule', icon: CalendarRange },
    { label: 'Slots', path: '/slots', icon: CalendarClock },
    { label: 'Bookings', path: '/bookings', icon: CalendarCheck },
    { label: 'Tournaments', path: '/tournaments', icon: Trophy },
    { label: 'Payments', path: '/payments', icon: Wallet },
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
    { label: 'Admins', path: '/admin/admins', icon: ShieldCheck },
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
      return [{ items: [dashboard, discover, forYou, explore, matches, teams, rivals, tournaments, myBookings] }, playerMoreSection, systemSection];
    case 'team_captain':
      // Captains run a team, so it leads their menu (and is theirs: "My teams").
      return [
        { items: [dashboard, { ...teams, label: 'My teams' }, matches, discover, forYou, explore, rivals, tournaments, myBookings] },
        playerMoreSection,
        systemSection,
      ];
    case 'admin':
      return [{ items: [dashboard] }, adminManageSection, adminInsightsSection, systemSection];
    default:
      return [{ items: [dashboard] }, systemSection];
  }
}
