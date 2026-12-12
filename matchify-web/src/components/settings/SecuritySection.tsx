import { useState } from 'react';
import type { FormEvent } from 'react';
import { Monitor } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { settingsService } from '@/services/settingsService';
import { formatRelativeTime } from '@/utils/formatters';
import { getPasswordStrength } from '@/utils/validation';
import type { LoginSession, PasswordFormValues } from '@/types';

const empty: PasswordFormValues = { currentPassword: '', newPassword: '', confirmPassword: '' };

function PasswordCard({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const form = useSettingsForm<PasswordFormValues>(empty, onDirtyChange);
  const [errors, setErrors] = useState<Partial<Record<keyof PasswordFormValues, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Accounts created with Google have no password yet: they set one without a current password.
  const needsCurrent = user?.google_only !== true;

  function change(patch: Partial<PasswordFormValues>) {
    form.update(patch);
    setErrors({});
    setServerError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const { currentPassword, newPassword, confirmPassword } = form.values;
    const next: typeof errors = {};
    if (needsCurrent && !currentPassword) next.currentPassword = 'Enter your current password.';
    if (!newPassword) next.newPassword = 'Enter a new password.';
    else if (newPassword.length < 8) next.newPassword = 'Use at least 8 characters.';
    else if (getPasswordStrength(newPassword).score < 3) next.newPassword = 'Add uppercase letters, numbers or symbols to make it stronger.';
    else if (newPassword === currentPassword) next.newPassword = 'Your new password must be different from the current one.';
    if (!confirmPassword) next.confirmPassword = 'Please confirm your new password.';
    else if (confirmPassword !== newPassword) next.confirmPassword = 'Passwords do not match.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      await settingsService.changePassword(user, form.values);
      form.markSaved(empty);
      if (!needsCurrent) updateUser({ google_only: false });
      toast({ title: needsCurrent ? 'Password changed' : 'Password set', description: 'Use your new password next time you sign in.', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={needsCurrent ? 'Change password' : 'Set a password'}
        description={needsCurrent ? 'Use a strong password you don’t use anywhere else.' : 'You sign in with Google. Add a password to also sign in with your email.'}
      />
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {needsCurrent && (
          <PasswordInput label="Current password" autoComplete="current-password" value={form.values.currentPassword} onChange={(v) => change({ currentPassword: v })} error={errors.currentPassword} />
        )}
        <div>
          <PasswordInput label="New password" autoComplete="new-password" value={form.values.newPassword} onChange={(v) => change({ newPassword: v })} error={errors.newPassword} />
          <PasswordStrengthMeter password={form.values.newPassword} />
        </div>
        <PasswordInput label="Confirm new password" autoComplete="new-password" value={form.values.confirmPassword} onChange={(v) => change({ confirmPassword: v })} error={errors.confirmPassword} />
        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
        <SaveBar dirty={form.dirty} saving={saving} saveLabel={needsCurrent ? 'Change password' : 'Set password'} onDiscard={() => { form.discard(); setErrors({}); setServerError(null); }} />
      </form>
    </Card>
  );
}

function SessionsList({ sessions, onChanged }: { sessions: LoginSession[]; onChanged: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [confirmAll, setConfirmAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const others = sessions.filter((s) => !s.current);

  async function revoke(session: LoginSession) {
    if (!user) return;
    setBusyId(session.id);
    try {
      await settingsService.revokeSession(user, session.id);
      toast({ title: 'Signed out', description: session.device, tone: 'success' });
      onChanged();
    } catch (err) {
      toast({ title: 'Couldn’t sign that device out', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function revokeAll() {
    if (!user) return;
    try {
      const { revoked } = await settingsService.revokeOtherSessions(user);
      toast({ title: 'Signed out of other devices', description: `${revoked} ${revoked === 1 ? 'device' : 'devices'} signed out.`, tone: 'success' });
      onChanged();
    } catch (err) {
      toast({ title: 'Something went wrong', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  return (
    <>
      <ul className="divide-y divide-border">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Monitor size={18} className="shrink-0 text-text-faint" />
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm text-text">
                  <span className="truncate">{s.device}</span>
                  {s.current && <Badge tone="brand">This device</Badge>}
                </p>
                <p className="text-xs text-text-faint">
                  {s.location} · {s.current ? 'Active now' : `Last active ${formatRelativeTime(s.lastActiveAt)}`}
                </p>
              </div>
            </div>
            {!s.current && (
              <Button size="sm" variant="secondary" disabled={busyId === s.id} onClick={() => revoke(s)} aria-label={`Sign out ${s.device}`}>
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          <Button variant="danger" onClick={() => setConfirmAll(true)}>
            Sign out of all other devices
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmAll}
        title="Sign out of all other devices?"
        description={`${others.length} ${others.length === 1 ? 'device' : 'devices'} will be signed out. You’ll stay signed in here.`}
        confirmLabel="Sign them out"
        cancelLabel="Keep them signed in"
        danger
        onClose={() => setConfirmAll(false)}
        onConfirm={revokeAll}
      />
    </>
  );
}

function SessionsCard() {
  const { user } = useAuth();
  const { state, reload } = useLoad(() => settingsService.getSessions(user as NonNullable<typeof user>), user?.id ?? '');
  return (
    <Card>
      <CardHeader title="Where you’re signed in" description="Sign out of any device you don’t recognise." />
      <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your sessions">
        {(sessions) => <SessionsList sessions={sessions} onChanged={reload} />}
      </SectionLoader>
    </Card>
  );
}

export function SecuritySection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <PasswordCard onDirtyChange={onDirtyChange} />
      <SessionsCard />
    </div>
  );
}
