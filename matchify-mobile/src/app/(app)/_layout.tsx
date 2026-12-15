import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { auth } from '@/auth/actions';
import { useUser } from '@/auth/session';
import { isAdmin, isPlayer, ownsVenues, seesAnalytics } from '@/lib/roles';
import { PushProvider } from '@/push/PushProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

export const unstable_settings = { anchor: '(tabs)' };

export default function AppLayout() {
  const { colors } = useTheme();
  const { email_verified, role } = useUser();

  // People confirm their email in the browser and come back: notice it without a restart.
  useEffect(() => {
    if (email_verified !== false) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void auth.reloadUser().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [email_verified]);

  return (
    <PushProvider>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.ink },
          headerTintColor: colors.text,
          headerTitleStyle: { fontFamily: font.heading, fontSize: 19 },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.ink },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="assistant" options={{ title: 'Ask Matchify' }} />
        <Stack.Screen name="facility/[id]" options={{ title: '' }} />
        <Stack.Screen name="map" options={{ title: 'Map' }} />
        <Stack.Screen name="match/[id]" options={{ title: 'Match' }} />
        <Stack.Screen name="booking/[id]" options={{ title: 'Booking' }} />
        <Stack.Screen name="book" options={{ title: 'Book a court' }} />
        <Stack.Screen name="settings/profile" options={{ title: 'Edit profile' }} />
        <Stack.Screen name="settings/password" options={{ title: 'Change password' }} />
        <Stack.Screen name="settings/devices" options={{ title: 'Signed-in devices' }} />
        <Stack.Screen name="settings/notifications" options={{ title: 'Notification settings' }} />
        <Stack.Screen name="settings/payment-details" options={{ title: 'Payment details' }} />
        <Stack.Screen name="support/index" options={{ title: 'Support' }} />
        <Stack.Screen name="support/[id]" options={{ title: 'Ticket' }} />
        <Stack.Screen name="how-ai-works" options={{ title: 'How the AI works' }} />
        {/* Tournaments: players follow and enter them, owners host them. */}
        <Stack.Protected guard={isPlayer(role) || ownsVenues(role)}>
          <Stack.Screen name="tournaments" options={{ title: 'Tournaments' }} />
          <Stack.Screen name="tournament/[id]" options={{ title: '' }} />
          <Stack.Screen name="leaderboard" options={{ title: 'Leaderboard' }} />
        </Stack.Protected>
        <Stack.Protected guard={isPlayer(role)}>
          <Stack.Screen name="teams" options={{ title: 'Teams' }} />
          <Stack.Screen name="team/[id]" options={{ title: '' }} />
          <Stack.Screen name="match/new" options={{ title: 'Organize a match' }} />
          <Stack.Screen name="player/[id]" options={{ title: '' }} />
          <Stack.Screen name="reliability" options={{ title: 'Reliability score' }} />
          <Stack.Screen name="for-you" options={{ title: 'For you' }} />
          <Stack.Screen name="rivals" options={{ title: 'Rivals' }} />
          <Stack.Screen name="events" options={{ title: 'Events' }} />
          <Stack.Screen name="players" options={{ title: 'Players' }} />
          <Stack.Screen name="history" options={{ title: 'History' }} />
          <Stack.Screen name="scoring" options={{ title: 'Scoring' }} />
          <Stack.Screen name="explore/index" options={{ title: 'Explore' }} />
          <Stack.Screen name="explore/[id]" options={{ title: '' }} />
        </Stack.Protected>
        <Stack.Protected guard={seesAnalytics(role)}>
          <Stack.Screen name="insights" options={{ title: 'Analytics' }} />
          <Stack.Screen name="reports" options={{ title: 'Reports' }} />
        </Stack.Protected>
        <Stack.Protected guard={isAdmin(role)}>
          <Stack.Screen name="moderation" options={{ title: 'Reviews' }} />
          <Stack.Screen name="admin/adverts" options={{ title: 'Adverts' }} />
          <Stack.Screen name="admin/ai" options={{ title: 'AI' }} />
          <Stack.Screen name="admin/policies" options={{ title: 'Policies' }} />
          <Stack.Screen name="admin/admins" options={{ title: 'Admins' }} />
        </Stack.Protected>
        {/* Owners' venue tools: other roles can't open them, even from a link (the API refuses them too). */}
        <Stack.Protected guard={ownsVenues(role)}>
          <Stack.Screen name="venue/[id]" options={{ title: '' }} />
          <Stack.Screen name="venue/form" options={{ title: 'Facility' }} />
          <Stack.Screen name="court/form" options={{ title: 'Court' }} />
          <Stack.Screen name="slots" options={{ title: 'Slots' }} />
          <Stack.Screen name="venue/policy" options={{ title: 'Cancellation policy' }} />
          <Stack.Screen name="pricing" options={{ title: 'Pricing' }} />
          <Stack.Screen name="payments" options={{ title: 'Payments' }} />
          <Stack.Screen name="staff" options={{ title: 'Staff' }} />
          <Stack.Screen name="tournament/new" options={{ title: 'Host a tournament' }} />
          <Stack.Screen name="adverts" options={{ title: 'Adverts' }} />
        </Stack.Protected>
      </Stack>
    </PushProvider>
  );
}
