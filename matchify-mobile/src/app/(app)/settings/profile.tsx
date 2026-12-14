import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { api } from '@/api/client';
import { useProfile } from '@/api/queries';
import type { UserProfile } from '@/api/types';
import { session } from '@/auth/session';
import { playerProfileSchema, profileSchema } from '@/auth/validation';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Notice } from '@/components/ui/Surface';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';

function ProfileForm({ profile }: { profile: UserProfile }) {
  const toast = useToast();
  const client = useQueryClient();
  const isPlayer = profile.role === 'player' || profile.role === 'team_captain';
  const form = useForm({
    schema: isPlayer ? playerProfileSchema : profileSchema,
    initial: { fullName: profile.fullName, phone: profile.phone, dateOfBirth: profile.dateOfBirth ?? '' },
    serverFields: { full_name: 'fullName', phone: 'phone', date_of_birth: 'dateOfBirth' },
    onSubmit: async (v: { fullName: string; phone: string; dateOfBirth?: string }) => {
      const saved = await api.patch<UserProfile>('/users/me', {
        full_name: v.fullName,
        phone: v.phone,
        // Players only; left out for other roles, so the server keeps what it has.
        ...(isPlayer ? { date_of_birth: v.dateOfBirth || null } : {}),
      });
      client.setQueryData(['profile'], saved);
      session.updateUser({ full_name: saved.fullName });
      toast('Profile updated.');
      router.back();
    },
  });
  return (
    <View style={{ gap: 16 }}>
      <Input label="Full name" value={form.values.fullName} onChangeText={(v) => form.set('fullName', v)} onBlur={() => form.check('fullName')} error={form.errors.fullName} autoComplete="name" autoCapitalize="words" maxLength={120} />
      <Input label="Phone" value={form.values.phone} onChangeText={(v) => form.set('phone', v)} onBlur={() => form.check('phone')} error={form.errors.phone} autoComplete="tel" keyboardType="phone-pad" maxLength={24} />
      {isPlayer && (
        <Input
          label="Date of birth (optional)"
          value={form.values.dateOfBirth}
          onChangeText={(v) => form.set('dateOfBirth', v)}
          onBlur={() => form.check('dateOfBirth')}
          error={form.errors.dateOfBirth}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
          maxLength={10}
          hint="Only you see this. Players over 35 get recovery advice sooner."
        />
      )}
      <Input label="Email" value={profile.email} editable={false} hint="Your email can’t be changed here." />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Save" loading={form.busy} onPress={() => void form.submit()} />
    </View>
  );
}

export default function EditProfile() {
  const { data, error, refetch } = useProfile();
  return <Screen>{data ? <ProfileForm profile={data} /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards height={70} />}</Screen>;
}
