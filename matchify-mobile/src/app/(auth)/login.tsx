import { Link, router } from 'expo-router';
import { useRef } from 'react';
import { Pressable, View, type TextInputInstance } from 'react-native';
import { auth } from '@/auth/actions';
import { useSession } from '@/auth/session';
import { loginSchema } from '@/auth/validation';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { Button } from '@/components/ui/Button';
import { Input, PasswordInput } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useForm } from '@/lib/useForm';

export default function Login() {
  const { ended } = useSession();
  const password = useRef<TextInputInstance>(null);
  const form = useForm({
    schema: loginSchema,
    initial: { email: '', password: '' },
    serverFields: { email: 'email', password: 'password' },
    onSubmit: (v) => auth.login(v.email, v.password),
  });
  return (
    <AuthScreen
      back={!ended}
      title="Welcome back"
      subtitle="Sign in with the same account as on the website."
      footer={
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
          <Text color="textMuted">New to Matchify?</Text>
          <Button label="Create an account" variant="ghost" size="md" onPress={() => router.replace('/register')} style={{ paddingHorizontal: 8 }} />
        </View>
      }
    >
      {ended && <Notice tone="warning">Your session has ended. Please sign in again.</Notice>}
      <View style={{ gap: 16 }}>
        <Input
          label="Email"
          value={form.values.email}
          onChangeText={(v) => form.set('email', v)}
          onBlur={() => form.check('email')}
          error={form.errors.email}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          returnKeyType="next"
          onSubmitEditing={() => password.current?.focus()}
          submitBehavior="submit"
          maxLength={255}
        />
        <PasswordInput
          ref={password}
          label="Password"
          value={form.values.password}
          onChangeText={(v) => form.set('password', v)}
          error={form.errors.password}
          autoComplete="current-password"
          returnKeyType="go"
          onSubmitEditing={() => void form.submit()}
          action={
            <Link href="/forgot-password" asChild>
              <Pressable accessibilityRole="link" hitSlop={12}>
                <Text variant="smallStrong" color="brand">
                  Forgot password?
                </Text>
              </Pressable>
            </Link>
          }
        />
        {form.formError && <Notice>{form.formError}</Notice>}
        <Button label={form.busy ? 'Signing in…' : 'Sign in'} loading={form.busy} onPress={() => void form.submit()} testID="submit" />
      </View>
      <GoogleSignIn />
    </AuthScreen>
  );
}
