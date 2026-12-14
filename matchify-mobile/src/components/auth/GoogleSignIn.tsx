import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { messageOf } from '@/api/http';
import { auth, type GoogleSignupNeeded } from '@/auth/actions';
import { askGoogle } from '@/auth/google';
import { googleSignupSchema } from '@/auth/validation';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PageTitle } from '@/components/ui/Screen';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { RolePicker, type RegisterRole } from './RolePicker';

/** Google's "G" in its own colours, as its branding rules ask. */
function GoogleLogo() {
  return (
    <Svg width={19} height={19} viewBox="0 0 48 48">
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

/** A Google account that is new to Matchify: how they'll use it, and their mobile number. */
function FinishSignup({ credential, info, onClose }: { credential: string; info: GoogleSignupNeeded; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const form = useForm({
    schema: googleSignupSchema,
    initial: { role: 'player' as RegisterRole, fullName: info.full_name, phone: '' },
    serverFields: { full_name: 'fullName', phone: 'phone' },
    onSubmit: async (v) => {
      await auth.google(credential, v);
      toast('Welcome to Matchify! Your account is ready.');
    },
  });
  return (
    <Modal visible animationType="slide" onRequestClose={() => (form.busy ? undefined : onClose())}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.ink }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 16 }}>
          <PageTitle title="Finish creating your account" subtitle={`Signed in with Google as ${info.email}.`} />
          <RolePicker value={form.values.role} onChange={(role) => form.set('role', role)} />
          <Input label="Full name" value={form.values.fullName} onChangeText={(v) => form.set('fullName', v)} error={form.errors.fullName} autoComplete="name" autoCapitalize="words" maxLength={120} />
          <Input label="Phone" value={form.values.phone} onChangeText={(v) => form.set('phone', v)} onBlur={() => form.check('phone')} error={form.errors.phone} placeholder="0300 1234567" autoComplete="tel" keyboardType="phone-pad" maxLength={24} />
          {form.formError && <Notice>{form.formError}</Notice>}
          <Text variant="small" color="textFaint">
            By creating an account you agree to the Terms of Service and Privacy Policy.
          </Text>
          <Button label="Create account" loading={form.busy} onPress={() => void form.submit()} testID="google-create" />
          <Button label="Not now" variant="ghost" size="md" disabled={form.busy} onPress={onClose} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** "Continue with Google", only when the API has a Google client ID; otherwise nothing is shown, as on the website. */
export function GoogleSignIn() {
  const { colors } = useTheme();
  const { data: clientId } = useQuery({ queryKey: ['google-client-id'], queryFn: auth.googleClientId, staleTime: 10 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ credential: string; info: GoogleSignupNeeded } | null>(null);
  const running = useRef(false);
  if (!clientId) return null;

  const start = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const credential = await askGoogle(clientId);
      const needed = credential ? await auth.google(credential) : null;
      if (credential && needed) setPending({ credential, info: needed });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        <Text variant="overline" color="textFaint">
          or
        </Text>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      </View>
      <Pressable
        testID="google"
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => void start()}
        style={({ pressed }) => ({ minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 11, borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: pressed ? colors.surfaceHover : colors.surface })}
      >
        {busy ? <ActivityIndicator color={colors.brand} /> : <GoogleLogo />}
        <Text variant="strong">Continue with Google</Text>
      </Pressable>
      {error && <Notice>{error}</Notice>}
      {pending && <FinishSignup {...pending} onClose={() => setPending(null)} />}
    </View>
  );
}
