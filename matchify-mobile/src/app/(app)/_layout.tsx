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
        <Stack.Screen name="wallet" options={{ title: 'Wallet' }} />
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
        </Stack.Protected>
        <Stack.Protected guard={seesAnalytics(role)}>
          <Stack.Screen name="insights" options={{ title: 'Analytics' }} />
        </Stack.Protected>
        <Stack.Protected guard={isAdmin(role)}>
          <Stack.Screen name="moderation" options={{ title: 'Reviews' }} />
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
        </Stack.Protected>
      </Stack>
    </PushProvider>
  );
}
