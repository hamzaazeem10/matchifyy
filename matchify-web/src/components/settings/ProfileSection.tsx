import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { settingsService } from '@/services/settingsService';
import { getInitials } from '@/utils/formatters';
import { roleLabels } from '@/utils/roles';
import { isValidPkMobile } from '@/utils/validation';
import type { ProfileFormValues, UserProfile } from '@/types';

interface SectionProps {
  onDirtyChange: (dirty: boolean) => void;
}

function ProfileForm({ profile, onDirtyChange }: SectionProps & { profile: UserProfile }) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const form = useSettingsForm<ProfileFormValues>({ fullName: profile.fullName, phone: profile.phone }, onDirtyChange);
  const [errors, setErrors] = useState<Partial<Record<keyof ProfileFormValues, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function change(patch: Partial<ProfileFormValues>) {
    form.update(patch);
    setErrors((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) }));
    setServerError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const next: typeof errors = {};
    if (form.values.fullName.trim().length < 3) next.fullName = 'Enter your full name (at least 3 characters).';
    if (!form.values.phone.trim()) next.phone = 'Phone number is required.';
    else if (!isValidPkMobile(form.values.phone)) next.phone = 'Enter a valid Pakistani mobile number, e.g. 0300 1234567.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      const saved = await settingsService.updateProfile(user, form.values);
      form.markSaved({ fullName: saved.fullName, phone: saved.phone });
      updateUser({ full_name: saved.fullName });
      toast({ title: 'Profile updated', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="mb-6 flex items-center gap-4">
        <span className="flex h-16 w-16 items-center justify-center rounded-full border border-border bg-surface-raised font-display text-xl font-bold text-text" aria-hidden="true">
          {getInitials(form.values.fullName || profile.fullName)}
        </span>
        <div>
          <p className="text-sm font-medium text-text">{user?.full_name ?? profile.fullName}</p>
          <div className="mt-1 flex items-center gap-3">
            <Badge tone="brand">{roleLabels[profile.role]}</Badge>
            {(profile.role === 'player' || profile.role === 'team_captain') && (
              <Link to={`/players/${profile.id}`} className="text-xs text-brand hover:underline">
                View public profile
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <Input label="Full name" autoComplete="name" required value={form.values.fullName} onChange={(e) => change({ fullName: e.target.value })} error={errors.fullName} />
        <Input label="Email" type="email" value={profile.email} readOnly hint="Your email is how you sign in. Contact support if you need to change it." />
        <Input label="Phone" type="tel" autoComplete="tel" required value={form.values.phone} onChange={(e) => change({ phone: e.target.value })} placeholder="0300 1234567" error={errors.phone} />
      </div>

      {serverError && (
        <p role="alert" className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <SaveBar dirty={form.dirty} saving={saving} onDiscard={() => { form.discard(); setErrors({}); setServerError(null); }} />
    </form>
  );
}

export function ProfileSection({ onDirtyChange }: SectionProps) {
  const { user } = useAuth();
  const { state, reload } = useLoad(() => settingsService.getProfile(user as NonNullable<typeof user>), user?.id ?? '');

  return (
    <Card>
      <CardHeader title="Profile" description="How you appear to players and facility owners." />
      <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your profile">
        {(profile) => <ProfileForm profile={profile} onDirtyChange={onDirtyChange} />}
      </SectionLoader>
    </Card>
  );
}
