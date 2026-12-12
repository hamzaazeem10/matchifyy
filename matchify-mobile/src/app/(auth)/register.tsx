import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useMemo, useRef } from 'react';
import { Pressable, View, type TextInputInstance } from 'react-native';
import { auth } from '@/auth/actions';
import { DEFAULT_EMAIL_DOMAINS } from '@/auth/emailDomains';
import { REGISTER_ROLES, registerSchema } from '@/auth/validation';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { Button } from '@/components/ui/Button';
import { Input, PasswordInput } from '@/components/ui/Input';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { roleDescriptions, roleLabels } from '@/lib/roles';
import { useForm } from '@/lib/useForm';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

type Role = (typeof REGISTER_ROLES)[number];

export default function Register() {
  const { colors } = useTheme();
  const toast = useToast();
  const { data: domains } = useQuery({ queryKey: ['email-domains'], queryFn: auth.emailDomains, staleTime: Infinity });
  const schema = useMemo(() => registerSchema(domains?.length ? domains : DEFAULT_EMAIL_DOMAINS), [domains]);
  const email = useRef<TextInputInstance>(null);
  const phone = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  const confirm = useRef<TextInputInstance>(null);

  const form = useForm({
    schema,
    initial: { role: 'player' as Role, fullName: '', email: '', phone: '', password: '', confirmPassword: '', acceptTerms: false },
    serverFields: { full_name: 'fullName', email: 'email', phone: 'phone', password: 'password', role: 'role' },
    onSubmit: async (v) => {
      await auth.register(v);
      toast('Welcome to Matchify! Check your inbox to confirm your email address.');
    },
  });
  const { values, errors, set, check } = form;

  return (
    <AuthScreen
      back
      title="Create your account"
      subtitle="Join Matchify to find games, courts and players."
      footer={
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
          <Text color="textMuted">Already have an account?</Text>
          <Button label="Sign in" variant="ghost" size="md" onPress={() => router.replace('/login')} style={{ paddingHorizontal: 8 }} />
        </View>
      }
    >
      <View style={{ gap: 16 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="I am a" style={{ gap: 7 }}>
          <Text variant="smallStrong" color="textMuted">
            I am a…
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {REGISTER_ROLES.map((role) => {
              const selected = values.role === role;
              return (
                <Pressable
                  key={role}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => set('role', role)}
                  style={{
                    flex: 1,
                    minHeight: 58,
                    padding: 8,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radius.xl,
                    borderWidth: 1.5,
                    borderColor: selected ? colors.brand : colors.border,
                    backgroundColor: selected ? colors.brandSoft : colors.surfaceRaised,
                  }}
                >
                  <Text variant="smallStrong" center>
                    {roleLabels[role]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text variant="small" color="textFaint">
            {roleDescriptions[values.role]}
          </Text>
        </View>

        <Input
          label="Full name"
          value={values.fullName}
          onChangeText={(v) => set('fullName', v)}
          onBlur={() => check('fullName')}
          error={errors.fullName}
          placeholder="Ahmed Khan"
          autoComplete="name"
          autoCapitalize="words"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => email.current?.focus()}
          maxLength={120}
        />
        <Input
          ref={email}
          label="Email"
          value={values.email}
          onChangeText={(v) => set('email', v)}
          onBlur={() => check('email')}
          error={errors.email}
          hint="Gmail, Outlook, Yahoo, iCloud, Proton or your Air University email."
          placeholder="you@gmail.com"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => phone.current?.focus()}
          maxLength={255}
        />
        <Input
          ref={phone}
          label="Phone"
          value={values.phone}
          onChangeText={(v) => set('phone', v)}
          onBlur={() => check('phone')}
          error={errors.phone}
          placeholder="0300 1234567"
          autoComplete="tel"
          keyboardType="phone-pad"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => password.current?.focus()}
          maxLength={24}
        />
        <View>
          <PasswordInput
            ref={password}
            label="Password"
            value={values.password}
            onChangeText={(v) => set('password', v)}
            onBlur={() => check('password')}
            error={errors.password}
            autoComplete="new-password"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => confirm.current?.focus()}
          />
          <PasswordStrengthMeter password={values.password} />
        </View>
        <PasswordInput
          ref={confirm}
          label="Confirm password"
          value={values.confirmPassword}
          onChangeText={(v) => set('confirmPassword', v)}
          onBlur={() => check('confirmPassword')}
          error={errors.confirmPassword}
          autoComplete="new-password"
          returnKeyType="done"
        />

        <View>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel="I agree to the Terms of Service and Privacy Policy"
            accessibilityState={{ checked: values.acceptTerms }}
            onPress={() => set('acceptTerms', !values.acceptTerms)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 44 }}
          >
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 7,
                borderWidth: 1.5,
                alignItems: 'center',
                justifyContent: 'center',
                borderColor: values.acceptTerms ? colors.brand : errors.acceptTerms ? colors.danger : colors.borderStrong,
                backgroundColor: values.acceptTerms ? colors.brand : colors.surfaceRaised,
              }}
            >
              {values.acceptTerms && <Check size={16} color={colors.onBrand} strokeWidth={3} />}
            </View>
            <Text variant="small" color="textMuted" style={{ flex: 1 }}>
              I agree to the Terms of Service and Privacy Policy.
            </Text>
          </Pressable>
          {errors.acceptTerms && (
            <Text variant="small" color="danger" accessibilityLiveRegion="polite">
              {errors.acceptTerms}
            </Text>
          )}
        </View>

        {form.formError && <Notice>{form.formError}</Notice>}
        {Object.values(errors).some(Boolean) && <Notice>Please check the fields marked in red.</Notice>}
        <Button label={form.busy ? 'Creating account…' : 'Create account'} loading={form.busy} onPress={() => void form.submit()} testID="submit" />
      </View>
    </AuthScreen>
  );
}
