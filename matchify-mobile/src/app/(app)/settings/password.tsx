import { router } from 'expo-router';
import { View } from 'react-native';
import { auth } from '@/auth/actions';
import { changePasswordSchema } from '@/auth/validation';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { Button } from '@/components/ui/Button';
import { PasswordInput } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';

export default function ChangePassword() {
  const toast = useToast();
  const form = useForm({
    schema: changePasswordSchema,
    initial: { currentPassword: '', password: '', confirmPassword: '' },
    serverFields: { current_password: 'currentPassword', new_password: 'password' },
    onSubmit: async (v) => {
      await auth.changePassword(v.currentPassword, v.password);
      toast('Password changed. Your other devices have been signed out.');
      router.back();
    },
  });
  const { values, errors, set, check } = form;
  return (
    <Screen>
      <Text color="textMuted">You’ll stay signed in here and be signed out everywhere else.</Text>
      <PasswordInput label="Current password" value={values.currentPassword} onChangeText={(v) => set('currentPassword', v)} error={errors.currentPassword} autoComplete="current-password" />
      <View>
        <PasswordInput label="New password" value={values.password} onChangeText={(v) => set('password', v)} onBlur={() => check('password')} error={errors.password} autoComplete="new-password" />
        <PasswordStrengthMeter password={values.password} />
      </View>
      <PasswordInput label="Confirm new password" value={values.confirmPassword} onChangeText={(v) => set('confirmPassword', v)} error={errors.confirmPassword} autoComplete="new-password" />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Change password" loading={form.busy} onPress={() => void form.submit()} />
    </Screen>
  );
}
