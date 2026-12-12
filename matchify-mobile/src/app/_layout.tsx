import NetInfo from '@react-native-community/netinfo';
import { Archivo_400Regular, Archivo_500Medium, Archivo_600SemiBold, Archivo_700Bold } from '@expo-google-fonts/archivo';
import { Oswald_600SemiBold, Oswald_700Bold } from '@expo-google-fonts/oswald';
import { focusManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { SplashScreen, Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, View } from 'react-native';
import { session, useSession } from '@/auth/session';
import { ErrorState } from '@/components/ui/States';
import { ToastProvider } from '@/components/ui/Toast';
import { queryClient } from '@/lib/queryClient';
import { setUpPush } from '@/push/push';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync();
void session.restore();
void setUpPush().catch(() => undefined);

// Data on screen refreshes when the app comes back to the front, and when the connection does.
onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((net) => setOnline(net.isConnected !== false)));
AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));

export const unstable_settings = { anchor: '(app)' };

/** A screen that crashed: say so and offer to open it again, instead of a blank app. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <ErrorState error={error} onRetry={() => void retry()} />
    </View>
  );
}

function Routes() {
  const { colors, isDark } = useTheme();
  const { status, user } = useSession();

  // One person's data must never be on screen for the next one.
  useEffect(() => () => queryClient.clear(), [user?.id]);

  useEffect(() => {
    const flush = () => void session.flushRevocations().catch(() => undefined);
    flush();
    return NetInfo.addEventListener((net) => net.isConnected && flush());
  }, []);

  if (status === 'loading') return null;
  const signedIn = status === 'signedIn';
  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.ink } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        {/* Opened from links in emails, signed in or not. */}
        <Stack.Screen name="verify-email" />
        <Stack.Screen name="reset-password" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Archivo_400Regular, Archivo_500Medium, Archivo_600SemiBold, Archivo_700Bold, Oswald_600SemiBold, Oswald_700Bold });
  const { status } = useSession();
  const ready = (fontsLoaded || !!fontError) && status !== 'loading';

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <Routes />
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
