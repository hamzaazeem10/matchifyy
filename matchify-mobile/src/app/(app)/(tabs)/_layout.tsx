import { Tabs } from 'expo-router';
import { BadgeCheck, Building2, CalendarCheck, CalendarDays, Compass, House, UserRound, Users, UsersRound, type LucideIcon } from 'lucide-react-native';
import { useUser } from '@/auth/session';
import { tabsFor, type TabName } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

const TABS: { name: TabName; title: string; icon: LucideIcon }[] = [
  { name: 'index', title: 'Home', icon: House },
  { name: 'discover', title: 'Discover', icon: Compass },
  { name: 'matches', title: 'Matches', icon: Users },
  { name: 'venues', title: 'Venues', icon: Building2 },
  { name: 'schedule', title: 'Schedule', icon: CalendarDays },
  { name: 'bookings', title: 'Bookings', icon: CalendarCheck },
  { name: 'approvals', title: 'Facilities', icon: BadgeCheck },
  { name: 'people', title: 'People', icon: UsersRound },
  { name: 'profile', title: 'Profile', icon: UserRound },
];

export default function TabLayout() {
  const { colors } = useTheme();
  const { role } = useUser();
  const visible = tabsFor(role);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontFamily: font.semibold, fontSize: 11, lineHeight: 15 },
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarHideOnKeyboard: true,
        sceneStyle: { backgroundColor: colors.ink },
      }}
    >
      {TABS.map(({ name, title, icon: Icon }) => (
        <Tabs.Protected key={name} guard={visible.includes(name)}>
          <Tabs.Screen name={name} options={{ title, tabBarIcon: ({ color }) => <Icon size={22} color={color} /> }} />
        </Tabs.Protected>
      ))}
    </Tabs>
  );
}
