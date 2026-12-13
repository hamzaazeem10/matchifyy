import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { BarChart3, Bell, Gauge, Globe, KeyRound, Landmark, LogOut, MessageCircle, MessageSquareWarning, Moon, PiggyBank, Receipt, Smartphone, Sun, SunMoon, UserRound, UsersRound } from 'lucide-react-native';
import { Alert, View } from 'react-native';
import { auth } from '@/auth/actions';
import { useUser } from '@/auth/session';
import { VerifyEmailReminder } from '@/components/home/Reminders';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { Badge, Card, Chip, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { APP_VERSION, WEB_URL } from '@/lib/config';
import { initials } from '@/lib/format';
import { isAdmin, isPlayer, ownsVenues, roleLabels } from '@/lib/roles';
import { useTheme, type ThemeChoice } from '@/theme/ThemeProvider';

const THEMES: { key: ThemeChoice; label: string }[] = [
  { key: 'system', label: 'System' },
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
];

export default function Profile() {
  const user = useUser();
  const { colors, choice, setChoice } = useTheme();
  const ThemeIcon = choice === 'light' ? Sun : choice === 'dark' ? Moon : SunMoon;

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You’ll stop getting notifications on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void auth.signOut() },
    ]);

  return (
    <Screen top>
      <PageTitle title="Profile" />
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text variant="heading" accessibilityRole="text" color="brand" maxFontSizeMultiplier={1}>
            {initials(user.full_name)}
          </Text>
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="heading">{user.full_name}</Text>
          <Text variant="small" color="textMuted">
            {user.email}
          </Text>
          <Badge label={roleLabels[user.role]} tone="brand" />
        </View>
      </Card>
      <VerifyEmailReminder />

      <Group title="Account">
        <Row icon={UserRound} label="Edit profile" onPress={() => router.push('/settings/profile')} />
        {(isPlayer(user.role) || user.role === 'ground_owner') && <Row icon={PiggyBank} label="Wallet" onPress={() => router.push('/wallet')} />}
        {isPlayer(user.role) && <Row icon={Gauge} label="Reliability score" detail="How dependable other players see you" onPress={() => router.push('/reliability')} />}
        {isPlayer(user.role) && <Row icon={UserRound} label="My public profile" onPress={() => router.push(`/player/${user.id}`)} />}
        <Row icon={Bell} label="Notification settings" onPress={() => router.push('/settings/notifications')} />
        <Row icon={MessageCircle} label="Ask Matchify" detail="Chat help in English or Urdu" onPress={() => router.push('/assistant')} last />
      </Group>
      {ownsVenues(user.role) && (
        <Group title="Business">
          <Row icon={BarChart3} label="Analytics" detail="Peak times, court usage, revenue" onPress={() => router.push('/insights')} />
          <Row icon={Receipt} label="Payments" detail="Revenue, money to collect, refunds" onPress={() => router.push('/payments')} />
          <Row icon={Landmark} label="Payment details" detail="Bank account players pay into" onPress={() => router.push('/settings/payment-details')} />
          <Row icon={UsersRound} label="Staff" detail="Front-desk accounts" onPress={() => router.push('/staff')} last />
        </Group>
      )}
      {isAdmin(user.role) && (
        <Group title="Admin">
          <Row icon={BarChart3} label="Analytics" detail="Bookings, usage, revenue and user activity" onPress={() => router.push('/insights')} />
          <Row icon={MessageSquareWarning} label="Reviews" detail="Remove reviews that break the rules" onPress={() => router.push('/moderation')} last />
        </Group>
      )}
      <Group title="Security">
        <Row icon={KeyRound} label="Change password" onPress={() => router.push('/settings/password')} />
        <Row icon={Smartphone} label="Signed-in devices" onPress={() => router.push('/settings/devices')} last />
      </Group>
      <Group title="App">
        <Row icon={ThemeIcon} label="Appearance" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          {THEMES.map((t) => (
            <Chip key={t.key} label={t.label} selected={choice === t.key} onPress={() => setChoice(t.key)} />
          ))}
        </View>
        <Row icon={Globe} label="Matchify on the web" detail="Downloadable reports and the assistant" onPress={() => void WebBrowser.openBrowserAsync(WEB_URL).catch(() => undefined)} last />
      </Group>
      <Group>
        <Row icon={LogOut} label="Sign out" danger onPress={confirmSignOut} last />
      </Group>
      <Text variant="small" color="textFaint" center>
        Matchify {APP_VERSION}
      </Text>
    </Screen>
  );
}
