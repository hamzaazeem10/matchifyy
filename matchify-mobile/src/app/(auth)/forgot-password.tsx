import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { auth } from '@/auth/actions';
import { forgotSchema } from '@/auth/validation';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useForm } from '@/lib/useForm';

export default function ForgotPassword() {
  const [sent, setSent] = useState<string | null>(null);
  const form = useForm({
    schema: forgotSchema,
    initial: { email: '' },
    serverFields: { email: 'email' },
    onSubmit: async ({ email }) => setSent((await auth.forgotPassword(email)).message),
  });

  if (sent) {
    return (
      <AuthScreen back title="Check your inbox">
        <Text color="textMuted">{sent}</Text>
        <Text variant="small" color="textFaint">
          The link works for 30 minutes. If nothing arrives, look in your spam folder.
        </Text>
        <Button label="Back to sign in" onPress={() => router.replace('/login')} />
        <Button label="Use a different email" variant="ghost" size="md" onPress={() => setSent(null)} />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen back title="Reset your password" subtitle="Enter your email and we’ll send you a link to choose a new one.">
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
          returnKeyType="send"
          onSubmitEditing={() => void form.submit()}
          maxLength={255}
        />
        {form.formError && <Notice>{form.formError}</Notice>}
        <Button label={form.busy ? 'Sending…' : 'Send reset link'} loading={form.busy} onPress={() => void form.submit()} testID="submit" />
      </View>
    </AuthScreen>
  );
}
