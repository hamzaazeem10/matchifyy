import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { policiesService } from '@/services/policiesService';
import { formatRelativeTime } from '@/utils/formatters';
import type { PlatformPolicies, PoliciesView } from '@/types';

/** The form keeps text, so a half-typed number isn't lost; percentages are shown as whole percents. */
interface Form {
  warnAfterNoShows: string;
  suspendAfterNoShows: string;
  windowDays: string;
  pause1: string;
  pause2: string;
  pause3: string;
  reminderPct: string;
  ownerAlertPct: string;
}
type Errors = Partial<Record<keyof Form, string>>;

const toForm = (p: PlatformPolicies): Form => ({
  warnAfterNoShows: String(p.penalties.warnAfterNoShows),
  suspendAfterNoShows: String(p.penalties.suspendAfterNoShows),
  windowDays: String(p.penalties.windowDays),
  pause1: String(p.penalties.suspensionDays[0]),
  pause2: String(p.penalties.suspensionDays[1]),
  pause3: String(p.penalties.suspensionDays[2]),
  reminderPct: String(Math.round(p.noShow.reminderAt * 100)),
  ownerAlertPct: String(Math.round(p.noShow.ownerAlertAt * 100)),
});

/** Same limits as the API (admin/policies.ts), checked here first so mistakes show next to their field. */
function validate(f: Form): { errors: Errors; value: PlatformPolicies | null } {
  const errors: Errors = {};
  const whole = (key: keyof Form, min: number, max: number) => {
    const n = Number(f[key]);
    if (f[key].trim() === '' || !Number.isInteger(n) || n < min || n > max) errors[key] = `Enter a whole number from ${min} to ${max}.`;
    return n;
  };
  const warn = whole('warnAfterNoShows', 1, 10);
  const suspend = whole('suspendAfterNoShows', 1, 20);
  const windowDays = whole('windowDays', 1, 365);
  const p1 = whole('pause1', 1, 365);
  const p2 = whole('pause2', 1, 365);
  const p3 = whole('pause3', 1, 365);
  const reminder = whole('reminderPct', 5, 95);
  const alert = whole('ownerAlertPct', 5, 95);
  if (!errors.pause2 && !errors.pause1 && p2 < p1) errors.pause2 = 'The second pause must be at least as long as the first.';
  if (!errors.pause3 && !errors.pause2 && p3 < p2) errors.pause3 = 'Later pauses must be at least as long as the second.';
  if (!errors.warnAfterNoShows && !errors.suspendAfterNoShows && warn > suspend) errors.warnAfterNoShows = 'The warning must come no later than the pause.';
  if (Object.keys(errors).length) return { errors, value: null };
  return {
    errors,
    value: {
      penalties: { warnAfterNoShows: warn, suspendAfterNoShows: suspend, windowDays, suspensionDays: [p1, p2, p3] },
      noShow: { reminderAt: reminder / 100, ownerAlertAt: alert / 100 },
    },
  };
}

function PoliciesForm({ view, onSaved }: { view: PoliciesView; onSaved: (v: PoliciesView) => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => toForm(view.policies));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(view.policies));
  const atDefaults = JSON.stringify(view.policies) === JSON.stringify(view.defaults);
  const set = (key: keyof Form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((x) => ({ ...x, [key]: undefined }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { errors: next, value } = validate(form);
    setErrors(next);
    if (!value) return;
    setSaving(true);
    try {
      onSaved(await policiesService.save(value, user?.full_name ?? 'Admin'));
      toast({ title: 'Policies saved', description: 'They apply from the next no-show or booking.', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t save the policies', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    setSaving(true);
    try {
      onSaved(await policiesService.reset());
      setConfirmReset(false);
      toast({ title: 'Back to the default policies', tone: 'success' });
    } catch (err) {
      toast({ title: 'Couldn’t reset the policies', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const d = view.defaults;
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <Card>
        <CardHeader title="No-show penalties" description="What happens when a player books and doesn’t turn up. Cancelling in time never counts." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="Warning after (no-shows)" type="number" inputMode="numeric" min={1} max={10} value={form.warnAfterNoShows} onChange={set('warnAfterNoShows')} error={errors.warnAfterNoShows} hint={`Default ${d.penalties.warnAfterNoShows}`} />
          <Input label="Pause booking after (no-shows)" type="number" inputMode="numeric" min={1} max={20} value={form.suspendAfterNoShows} onChange={set('suspendAfterNoShows')} error={errors.suspendAfterNoShows} hint={`Default ${d.penalties.suspendAfterNoShows}`} />
          <Input label="…within (days)" type="number" inputMode="numeric" min={1} max={365} value={form.windowDays} onChange={set('windowDays')} error={errors.windowDays} hint={`Default ${d.penalties.windowDays}`} />
          <Input label="First pause (days)" type="number" inputMode="numeric" min={1} max={365} value={form.pause1} onChange={set('pause1')} error={errors.pause1} hint={`Default ${d.penalties.suspensionDays[0]}`} />
          <Input label="Second pause (days)" type="number" inputMode="numeric" min={1} max={365} value={form.pause2} onChange={set('pause2')} error={errors.pause2} hint={`Default ${d.penalties.suspensionDays[1]}`} />
          <Input label="Every later pause (days)" type="number" inputMode="numeric" min={1} max={365} value={form.pause3} onChange={set('pause3')} error={errors.pause3} hint={`Default ${d.penalties.suspensionDays[2]}`} />
        </div>
      </Card>

      <Card>
        <CardHeader title="No-show alerts" description="When the AI expects a no-show. Higher numbers mean fewer, surer alerts." />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Remind the player at (% risk)" type="number" inputMode="numeric" min={5} max={95} value={form.reminderPct} onChange={set('reminderPct')} error={errors.reminderPct} hint={`Sent 2 hours before the session. Default ${Math.round(d.noShow.reminderAt * 100)}%`} />
          <Input label="Alert the owner at (% risk)" type="number" inputMode="numeric" min={5} max={95} value={form.ownerAlertPct} onChange={set('ownerAlertPct')} error={errors.ownerAlertPct} hint={`Also marks the booking High risk. Default ${Math.round(d.noShow.ownerAlertAt * 100)}%`} />
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-text-muted">
          {view.updatedAt ? `Last changed ${formatRelativeTime(view.updatedAt)}${view.updatedBy ? ` by ${view.updatedBy}` : ''}.` : 'Using the default policies.'}
        </p>
        <div className="flex gap-2">
          {!atDefaults && (
            <Button type="button" variant="secondary" onClick={() => setConfirmReset(true)} disabled={saving}>
              Reset to defaults
            </Button>
          )}
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => { setForm(toForm(view.policies)); setErrors({}); }} disabled={saving}>
              Discard
            </Button>
          )}
          <Button type="submit" disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save policies'}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset to the default policies?"
        description="Penalties and alert thresholds go back to the values Matchify started with. Pauses already given stay as they are."
        confirmLabel="Reset"
        onClose={() => setConfirmReset(false)}
        onConfirm={() => void reset()}
      />
    </form>
  );
}

/** Admin → Policies: system-level controls (no-show penalties and AI alert thresholds). */
export function AdminPolicies() {
  const { state, reload } = useLoad<PoliciesView>(() => policiesService.get(), 'policies');
  const [view, setView] = useState<PoliciesView | null>(null);
  // A new form after each save or reset, so it starts from what the server now holds.
  const [version, setVersion] = useState(0);
  const current = view ?? (state.status === 'ready' ? state.data : null);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">Policies</h1>
        <p className="mt-1 text-sm text-text-muted">Platform-wide rules. Changes apply from the next booking or no-show; nothing already decided is changed.</p>
      </div>
      {current ? (
        <PoliciesForm
          key={version}
          view={current}
          onSaved={(v) => {
            setView(v);
            setVersion((n) => n + 1);
          }}
        />
      ) : state.status === 'error' ? (
        <ErrorState title="We couldn’t load the policies" onRetry={reload} />
      ) : (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-48" />
          <Skeleton className="h-32" />
        </div>
      )}
    </div>
  );
}
