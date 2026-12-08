import { useState } from 'react';
import type { FormEvent } from 'react';
import { Info } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { SaveBar } from '@/components/settings/SaveBar';
import { SectionLoader } from '@/components/settings/SectionLoader';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useSettingsForm } from '@/hooks/useSettingsForm';
import { useToast } from '@/hooks/useToast';
import { ALLOWED_ADVANCE_DAYS, ALLOWED_CANCELLATION_HOURS, ALLOWED_SLOT_MINUTES, settingsService } from '@/services/settingsService';
import type { BookingSettings } from '@/types';

function BookingForm({ initial, onDirtyChange }: { initial: BookingSettings; onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const form = useSettingsForm<BookingSettings>(initial, onDirtyChange);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function change(patch: Partial<BookingSettings>) {
    form.update(patch);
    setServerError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setServerError(null);
    try {
      form.markSaved(await settingsService.saveBookingSettings(user, form.values));
      toast({ title: 'Booking rules saved', tone: 'success' });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <Switch label="Confirm bookings automatically" description="When off, you review and confirm each booking request yourself." checked={form.values.autoConfirm} onChange={(v) => change({ autoConfirm: v })} />
      <Switch label="Require payment up front" description="Players must pay when they book. Pay-at-venue bookings are not offered." checked={form.values.requireAdvancePayment} onChange={(v) => change({ requireAdvancePayment: v })} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Select label="Free cancellation" value={String(form.values.freeCancellationHours)} onChange={(e) => change({ freeCancellationHours: Number(e.target.value) })}>
          {ALLOWED_CANCELLATION_HOURS.map((h) => (
            <option key={h} value={h}>
              {h === 0 ? 'Not offered' : `Up to ${h} hours before`}
            </option>
          ))}
        </Select>
        <Select label="Book up to" value={String(form.values.advanceBookingDays)} onChange={(e) => change({ advanceBookingDays: Number(e.target.value) })}>
          {ALLOWED_ADVANCE_DAYS.map((d) => (
            <option key={d} value={d}>
              {d} days ahead
            </option>
          ))}
        </Select>
        <Select label="Default slot length" value={String(form.values.defaultSlotMinutes)} onChange={(e) => change({ defaultSlotMinutes: Number(e.target.value) })}>
          {ALLOWED_SLOT_MINUTES.map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </Select>
      </div>

      <p className="flex items-start gap-2 text-xs text-text-faint">
        <Info size={14} className="mt-0.5 shrink-0" />
        These rules apply to all your facilities. Matchify’s servers enforce them when players book, so changes take effect for new bookings only.
      </p>

      {serverError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {serverError}
        </p>
      )}
      <SaveBar dirty={form.dirty} saving={saving} onDiscard={() => { form.discard(); setServerError(null); }} />
    </form>
  );
}

export function BookingSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { user } = useAuth();
  const { state, reload } = useLoad(() => settingsService.getBookingSettings(user as NonNullable<typeof user>), user?.id ?? '');
  return (
    <Card>
      <CardHeader title="Booking rules" description="How players can book your courts." />
      <SectionLoader state={state} onRetry={reload} errorTitle="We couldn't load your booking rules">
        {(settings) => <BookingForm initial={settings} onDirtyChange={onDirtyChange} />}
      </SectionLoader>
    </Card>
  );
}
