import { router, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { auth } from '@/auth/actions';
import { session } from '@/auth/session';
import { resetSchema } from '@/auth/validation';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { Button } from '@/components/ui/Button';
import { PasswordInput } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Surface';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';

/** Opened from the reset email, and from a staff invitation (the same link with &invite=1). */
export default function ResetPassword() {
  const params = useLocalSearchParams<{ token?: string; invite?: string }>();
  const token = typeof params.token === 'string' ? params.token : '';
  const invite = params.invite === '1';
  const toast = useToast();
  const confirm = useRef<TextInputInstance>(null);
  const form = useForm({
    schema: resetSchema,
    initial: { password: '', confirmPassword: '' },
    serverFields: { newPassword: 'password' },
    onSubmit: async ({ password }) => {
      const { message } = await auth.resetPassword(token, password);
      // The server has ended this account's sessions everywhere, this phone included.
      if (session.getState().status === 'signedIn') await auth.signOut();
      toast(invite ? 'You’re all set. Sign in with the password you just chose.' : message);
      router.replace('/login');
    },
  });

  if (!token) {
    return (
      <AuthScreen back title="This link is incomplete" subtitle="Open the link from your email again, or ask for a new one. Reset links work for 30 minutes.">
        <Button label="Request a new link" onPress={() => router.replace('/forgot-password')} />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      back
      title={invite ? 'Welcome to Matchify' : 'Set a new password'}
      subtitle={invite ? 'You’ve been added as facility staff. Choose a password to finish setting up your account.' : 'You’ll be signed out on all your devices.'}
    >
      <View style={{ gap: 16 }}>
        <View>
          <PasswordInput
            label="New password"
            value={form.values.password}
            onChangeText={(v) => form.set('password', v)}
            onBlur={() => form.check('password')}
            error={form.errors.password}
            autoComplete="new-password"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => confirm.current?.focus()}
          />
          <PasswordStrengthMeter password={form.values.password} />
        </View>
        <PasswordInput
          ref={confirm}
          label="Confirm new password"
          value={form.values.confirmPassword}
          onChangeText={(v) => form.set('confirmPassword', v)}
          error={form.errors.confirmPassword}
          autoComplete="new-password"
          returnKeyType="go"
          onSubmitEditing={() => void form.submit()}
        />
        {form.formError && <Notice>{form.formError}</Notice>}
        <Button label={invite ? 'Set password' : 'Update password'} loading={form.busy} onPress={() => void form.submit()} testID="submit" />
      </View>
    </AuthScreen>
  );
}
