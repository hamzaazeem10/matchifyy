import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { api } from '@/api/client';
import { useProfile } from '@/api/queries';
import type { UserProfile } from '@/api/types';
import { session } from '@/auth/session';
import { profileSchema } from '@/auth/validation';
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
  const form = useForm({
    schema: profileSchema,
    initial: { fullName: profile.fullName, phone: profile.phone },
    serverFields: { full_name: 'fullName', phone: 'phone' },
    onSubmit: async (v) => {
      const saved = await api.patch<UserProfile>('/users/me', { full_name: v.fullName, phone: v.phone });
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
