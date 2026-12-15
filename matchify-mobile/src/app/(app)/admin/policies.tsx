import { useState } from 'react';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import { usePolicies, useSavePolicies, type PlatformPolicies, type PoliciesView } from '@/api/more';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatStamp } from '@/lib/format';

type Form = Record<'warn' | 'suspend' | 'window' | 'd1' | 'd2' | 'd3' | 'reminder' | 'alert', string>;
const toForm = (p: PlatformPolicies): Form => ({
  warn: String(p.penalties.warnAfterNoShows),
  suspend: String(p.penalties.suspendAfterNoShows),
  window: String(p.penalties.windowDays),
  d1: String(p.penalties.suspensionDays[0]),
  d2: String(p.penalties.suspensionDays[1]),
  d3: String(p.penalties.suspensionDays[2]),
  reminder: String(Math.round(p.noShow.reminderAt * 100)),
  alert: String(Math.round(p.noShow.ownerAlertAt * 100)),
});

/** The same limits the API checks; one message per field. */
function problems(f: Form): Partial<Form> {
  const e: Partial<Form> = {};
  const int = (k: keyof Form, min: number, max: number) => {
    if (!/^\d+$/.test(f[k]) || Number(f[k]) < min || Number(f[k]) > max) e[k] = `A whole number from ${min} to ${max}.`;
  };
  int('warn', 1, 10);
  int('suspend', 1, 20);
  int('window', 1, 365);
  int('d1', 1, 365);
  int('d2', 1, 365);
  int('d3', 1, 365);
  int('reminder', 5, 95);
  int('alert', 5, 95);
  if (!e.suspend && !e.warn && Number(f.suspend) < Number(f.warn)) e.warn = 'The warning must come no later than the pause.';
  if (!e.d2 && !e.d1 && Number(f.d2) < Number(f.d1)) e.d2 = 'Each later pause must be at least as long as the one before.';
  if (!e.d3 && !e.d2 && Number(f.d3) < Number(f.d2)) e.d3 = 'Each later pause must be at least as long as the one before.';
  return e;
}

/** No-show penalties and AI no-show thresholds for the whole platform (website: Admin → Policies). */
export default function AdminPolicies() {
  const { data, error, refetch } = usePolicies();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  // A new key after each save or reset, so the form starts again from what the server now holds.
  return <PoliciesForm key={data.updatedAt ?? 'defaults'} data={data} refetch={refetch} />;
}

function PoliciesForm({ data, refetch }: { data: PoliciesView; refetch: () => Promise<unknown> }) {
  const toast = useToast();
  const save = useSavePolicies();
  const [f, setF] = useState<Form>(() => toForm(data.policies));
  const [errors, setErrors] = useState<Partial<Form>>({});
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const p = problems(f);
    setErrors(p);
    if (Object.keys(p).length) return;
    save.mutate(
      {
        penalties: { warnAfterNoShows: Number(f.warn), suspendAfterNoShows: Number(f.suspend), windowDays: Number(f.window), suspensionDays: [Number(f.d1), Number(f.d2), Number(f.d3)] },
        noShow: { reminderAt: Number(f.reminder) / 100, ownerAlertAt: Number(f.alert) / 100 },
      },
      { onSuccess: () => toast('Policies saved'), onError: (e) => toast(messageOf(e), 'error') },
    );
  };
  const reset = () =>
    Alert.alert('Go back to the defaults?', 'Every value returns to Matchify’s default.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Use defaults', onPress: () => save.mutate(null, { onSuccess: () => toast('Defaults restored'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  const field = (k: keyof Form, label: string, hint?: string) => <Input label={label} value={f[k]} onChangeText={(v) => set(k, v)} error={errors[k]} hint={hint} keyboardType="number-pad" maxLength={3} />;
  return (
    <Screen onRefresh={refetch}>
      {data.updatedAt && (
        <Text variant="small" color="textFaint">
          Last changed {formatStamp(data.updatedAt)}
          {data.updatedBy ? ` by ${data.updatedBy}` : ''}
        </Text>
      )}
      <Card style={{ gap: 10 }}>
        <Text variant="heading">No-show penalties</Text>
        {field('warn', 'Warn after this many no-shows')}
        {field('suspend', 'Pause booking after this many no-shows')}
        {field('window', 'Counted over this many days')}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>{field('d1', '1st pause (days)')}</View>
          <View style={{ flex: 1 }}>{field('d2', '2nd pause')}</View>
          <View style={{ flex: 1 }}>{field('d3', '3rd and later')}</View>
        </View>
      </Card>
      <Card style={{ gap: 10 }}>
        <Text variant="heading">AI no-show prediction</Text>
        {field('reminder', 'Remind the player at this risk (%)', '2 hours before the session')}
        {field('alert', 'Alert the venue at this risk (%)')}
      </Card>
      <Notice tone="info">Changes apply to new no-shows and new predictions; nothing already decided changes.</Notice>
      <Button label="Save policies" loading={save.isPending} onPress={submit} />
      <Button label="Use the defaults" variant="secondary" disabled={save.isPending} onPress={reset} />
    </Screen>
  );
}
