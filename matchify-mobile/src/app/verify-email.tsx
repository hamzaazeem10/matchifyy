import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { ApiError, messageOf } from '@/api/http';
import { auth } from '@/auth/actions';
import { useSession } from '@/auth/session';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/theme/ThemeProvider';

type State = { kind: 'checking' } | { kind: 'done'; message: string } | { kind: 'failed'; message: string; retry: boolean };

/** Opened from the confirmation email. The link works once. */
export default function VerifyEmail() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const { colors } = useTheme();
  const { status } = useSession();
  const [state, setState] = useState<State>(
    token ? { kind: 'checking' } : { kind: 'failed', message: 'This confirmation link is incomplete. Open it from your email again.', retry: false },
  );
  const started = useRef<string | null>(null);

  const confirm = useCallback(() => {
    if (typeof token !== 'string') return;
    setState({ kind: 'checking' });
    auth
      .verifyEmail(token)
      .then((r) => setState({ kind: 'done', message: r.message }))
      .catch((error: unknown) => setState({ kind: 'failed', message: messageOf(error), retry: error instanceof ApiError && error.offline }));
  }, [token]);

  useEffect(() => {
    // Once per link, even if effects run twice: the token is single use.
    if (!token || started.current === token) return;
    started.current = token;
    confirm();
  }, [token, confirm]);

  const next = status === 'signedIn' ? { label: 'Continue', to: '/' as const } : { label: 'Sign in', to: '/login' as const };
  if (state.kind === 'checking') {
    return (
      <AuthScreen title="Confirming your email">
        <ActivityIndicator color={colors.brand} size="large" accessibilityLabel="Confirming your email" />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen title={state.kind === 'done' ? 'Email confirmed' : 'We couldn’t confirm your email'} subtitle={state.message}>
      {state.kind === 'failed' && state.retry && <Button label="Try again" onPress={confirm} />}
      <Button label={next.label} variant={state.kind === 'done' ? 'primary' : 'secondary'} onPress={() => router.replace(next.to)} />
    </AuthScreen>
  );
}
