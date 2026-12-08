import { useState } from 'react';
import type { FormEvent } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { settingsService } from '@/services/settingsService';
import { categoriesForRole, categoryInfo } from '@/utils/settings';
import type { NotificationPreferences, PreferenceCategory } from '@/types';

function PreferencesForm({ initial, onDirtyChange }: { initial: NotificationPreferences; onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const form = useSettingsForm<NotificationPreferences>(initial, onDirtyChange);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!user) return null;

  function toggle(category: PreferenceCategory, channel: 'email' | 'inApp', value: boolean) {
    form.update({ categories: { ...form.values.categories, [category]: { ...form.values.categories[category], [channel]: value } } });
    setServerError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setServerError(null);
    try {
      const saved = await settingsService.saveNotificationPreferences(user, form.values);
      form.markSaved(saved);
      toast({ title: 'Notification preferences saved', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="grid grid-cols-[1fr_4rem_4rem] items-end gap-x-4 border-b border-border pb-2 text-xs font-semibold uppercase tracking-wider text-text-faint">
        <span>Notify me about</span>
        <span className="text-center">Email</span>
        <span className="text-center">In-app</span>
      </div>
      <ul className="divide-y divide-border">
        {categoriesForRole(user.role).map((category) => {
          const info = categoryInfo[category];
          const locked = category === 'system';
          return (
            <li key={category} className="grid grid-cols-[1fr_4rem_4rem] items-center gap-x-4 py-3">
              <div className="min-w-0">
                <p className="text-sm text-text">{info.label}</p>
                <p className="text-xs text-text-muted">{locked ? `${info.description}. Always on in the app.` : info.description}</p>
              </div>
              <div className="flex justify-center">
                <Switch hideLabel label={`${info.label} by email`} checked={form.values.categories[category].email} onChange={(v) => toggle(category, 'email', v)} />
              </div>
              <div className="flex justify-center">
                <Switch hideLabel label={`${info.label} in the app`} checked={form.values.categories[category].inApp} disabled={locked} onChange={(v) => toggle(category, 'inApp', v)} />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-2 border-t border-border pt-4">
        <Switch label="Promotions and tips by email" description="Occasional news about new Matchify features and offers." checked={form.values.promotionsEmail} onChange={(v) => form.update({ promotionsEmail: v })} />
      </div>

      {serverError && (
        <p role="alert" className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <SaveBar dirty={form.dirty} saving={saving} onDiscard={() => { form.discard(); setServerError(null); }} />
    </form>
  );
}

export function NotificationsSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const { state, reload } = useLoad(() => settingsService.getNotificationPreferences(user as NonNullable<typeof user>), user?.id ?? '');
  return (
    <Card>
      <CardHeader title="Notifications" description="Choose how Matchify keeps you in the loop." />
      <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your preferences">
        {(prefs) => <PreferencesForm initial={prefs} onDirtyChange={onDirtyChange} />}
      </SectionLoader>
    </Card>
  );
}
