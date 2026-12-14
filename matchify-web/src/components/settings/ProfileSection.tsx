import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Loader2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { MAX_BIO_LENGTH, MAX_PHOTO_BYTES, settingsService } from '@/services/settingsService';
import { PICTURE_TYPES, preparePicture } from '@/utils/media';
import { roleLabels } from '@/utils/roles';
import { isValidPkMobile } from '@/utils/validation';
import type { ProfileFormValues, UserProfile } from '@/types';

/** Whole years between a YYYY-MM-DD date and `today`, or null for an unreadable date. */
function ageOn(dateOfBirth: string, today: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const before = today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d);
  return today.getFullYear() - y - (before ? 1 : 0);
}

interface SectionProps {
  onDirtyChange: (dirty: boolean) => void;
}

/** The photo saves straight away, on its own: it isn't part of the form's unsaved changes. */
function PhotoPicker({ name, initial }: { name: string; initial: string | null }) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  async function save(image: string | null) {
    if (!user) return;
    const url = await settingsService.savePhoto(user, image);
    setPhoto(url);
    updateUser({ avatar_url: url ?? undefined });
    toast({ title: image ? 'Photo updated' : 'Photo removed', tone: 'success' });
  }

  async function pick(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      await save(await preparePicture(file, { maxSide: 512, square: true, maxBytes: MAX_PHOTO_BYTES }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That photo couldn’t be saved. Please try again.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = ''; // picking the same file again still counts as a change
    }
  }

  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center">
      <Avatar name={name} src={photo} size="xl" className="border-2 border-brand/30" />
      <div className="min-w-0">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={busy} aria-busy={busy || undefined} onClick={() => input.current?.click()}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Camera size={14} aria-hidden="true" />}
            {busy ? 'Saving…' : photo ? 'Change photo' : 'Add photo'}
          </Button>
          {photo && (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
              Remove
            </Button>
          )}
        </div>
        <input ref={input} type="file" accept={PICTURE_TYPES.join(',')} aria-label="Choose a profile photo" className="sr-only" tabIndex={-1} onChange={(e) => void pick(e.target.files?.[0])} />
        <p className="mt-2 text-xs text-text-faint">PNG, JPEG or WebP. We crop it to a square and shrink it for you. Other players can see it.</p>
        {error && (
          <p role="alert" className="mt-1.5 text-xs text-danger">
            {error}
          </p>
        )}
      </div>
      <ConfirmDialog open={removing} title="Remove your photo?" description="Players will see your initials instead." confirmLabel="Remove photo" busyLabel="Removing…" cancelLabel="Keep it" danger onClose={() => setRemoving(false)} onConfirm={() => save(null)} />
    </div>
  );
}

function ProfileForm({ profile, onDirtyChange }: SectionProps & { profile: UserProfile }) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const isPlayer = profile.role === 'player' || profile.role === 'team_captain';
  const initial: ProfileFormValues = isPlayer
    ? { fullName: profile.fullName, phone: profile.phone, dateOfBirth: profile.dateOfBirth ?? '', bio: profile.bio ?? '' }
    : { fullName: profile.fullName, phone: profile.phone };
  const form = useSettingsForm<ProfileFormValues>(initial, onDirtyChange);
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
    if (form.values.dateOfBirth) {
      const age = ageOn(form.values.dateOfBirth, new Date());
      if (age === null || age < 10 || age > 100) next.dateOfBirth = 'Enter a date of birth between 10 and 100 years ago.';
    }
    if ((form.values.bio ?? '').trim().length > MAX_BIO_LENGTH) next.bio = `Keep your bio under ${MAX_BIO_LENGTH} characters.`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      const saved = await settingsService.updateProfile(user, form.values);
      form.markSaved(isPlayer ? { fullName: saved.fullName, phone: saved.phone, dateOfBirth: saved.dateOfBirth ?? '', bio: saved.bio ?? '' } : { fullName: saved.fullName, phone: saved.phone });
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
      <PhotoPicker name={form.values.fullName || profile.fullName} initial={profile.photoUrl ?? null} />
      <div className="mb-6 flex items-center gap-4">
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
        {isPlayer && (
          <Input
            label="Date of birth (optional)"
            type="date"
            autoComplete="bday"
            value={form.values.dateOfBirth ?? ''}
            onChange={(e) => change({ dateOfBirth: e.target.value })}
            error={errors.dateOfBirth}
            hint="Only you see this. Players over 35 get recovery advice sooner in the training-load check."
          />
        )}
        {isPlayer && (
          <Textarea
            label="About you (optional)"
            value={form.values.bio ?? ''}
            maxLength={MAX_BIO_LENGTH}
            placeholder="What you play, when you’re usually free, what kind of games you like."
            onChange={(e) => change({ bio: e.target.value })}
            error={errors.bio}
            hint={`Shown on your public profile. ${MAX_BIO_LENGTH - (form.values.bio ?? '').length} characters left.`}
          />
        )}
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
