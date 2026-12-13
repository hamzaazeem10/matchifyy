import { Stack, useLocalSearchParams } from 'expo-router';
import { Tags } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { z } from 'zod';
import { messageOf } from '@/api/http';
import { useOwnCourts, useOwnFacility, type OwnCourt } from '@/api/owner';
import { describeAdjust, describeDays, useApplyRules, useDeleteRule, usePricingRules, useSaveRule, useToggleRule, WEEKDAYS, type PricingRule } from '@/api/ownerBusiness';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatTimeRange } from '@/lib/format';
import { useForm } from '@/lib/useForm';
import { minutesOf, normaliseTime } from '@/lib/venueValidation';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const time = (label: string) => z.string().trim().transform(normaliseTime).pipe(z.string().regex(TIME, `${label}: use 24-hour time, e.g. 18:00 (24:00 for midnight).`));

/** The server's rule checks (pricing/routes.ts), with its messages. */
const ruleSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the rule a name.').max(60, 'Keep the name under 60 characters.'),
    courtId: z.string().nullable(),
    days: z.array(z.number()).min(1, 'Choose at least one day.'),
    startTime: time('Start'),
    endTime: time('End'),
    adjustType: z.enum(['percent', 'fixed']),
    adjustValue: z.string().trim().refine((v) => v !== '' && Number.isFinite(Number(v)), 'Enter a number.').transform(Number),
  })
  .superRefine((v, ctx) => {
    if (minutesOf(v.endTime) <= minutesOf(v.startTime)) ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time.' });
    if (v.adjustType === 'percent') {
      if (v.adjustValue === 0) ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Use a change other than 0%.' });
      else if (v.adjustValue < -90 || v.adjustValue > 300) ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Use a change between -90% and +300%.' });
    } else if (v.adjustValue <= 0 || v.adjustValue > 1_000_000) ctx.addIssue({ code: 'custom', path: ['adjustValue'], message: 'Enter an hourly price above zero.' });
  });

const PRESETS: { label: string; days: number[] }[] = [
  { label: 'Weekdays', days: [1, 2, 3, 4, 5] },
  { label: 'Weekends', days: [6, 7] },
  { label: 'Every day', days: [1, 2, 3, 4, 5, 6, 7] },
];

function RuleForm({ facilityId, courts, rule, onDone }: { facilityId: string; courts: OwnCourt[]; rule?: PricingRule; onDone: () => void }) {
  const toast = useToast();
  const save = useSaveRule();
  const form = useForm({
    schema: ruleSchema,
    initial: {
      name: rule?.name ?? '',
      courtId: rule?.courtId ?? (null as string | null),
      days: rule?.days ?? ([] as number[]),
      startTime: rule?.startTime ?? '',
      endTime: rule?.endTime ?? '',
      adjustType: rule?.adjustType ?? ('percent' as 'percent' | 'fixed'),
      adjustValue: rule ? String(rule.adjustValue) : '',
    },
    serverFields: { name: 'name', courtId: 'courtId', days: 'days', startTime: 'startTime', endTime: 'endTime', adjustType: 'adjustType', adjustValue: 'adjustValue' },
    onSubmit: async (v) => {
      await save.mutateAsync({ ruleId: rule?.id, input: { ...v, facilityId, active: rule?.active ?? true } });
      toast(rule ? 'Rule saved. Tap “Apply to open slots” to re-price slots already created.' : 'Rule added. New slots in its hours get its price.');
      onDone();
    },
  });
  const { values, errors, set, check } = form;
  const toggleDay = (d: number) => set('days', values.days.includes(d) ? values.days.filter((x) => x !== d) : [...values.days, d].sort());
  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">{rule ? 'Edit rule' : 'New pricing rule'}</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Input label="Name" placeholder="Evening peak" value={values.name} onChangeText={(v) => set('name', v)} onBlur={() => check('name')} error={errors.name} maxLength={60} />
      <Text variant="smallStrong" color="textMuted">
        Applies to
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label="Whole venue" selected={values.courtId === null} onPress={() => set('courtId', null)} />
        {courts.map((c) => (
          <Chip key={c.id} label={c.name} selected={values.courtId === c.id} onPress={() => set('courtId', c.id)} />
        ))}
      </View>
      <Text variant="smallStrong" color="textMuted">
        Days
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {WEEKDAYS.map((d, i) => (
          <Chip key={d} label={d} selected={values.days.includes(i + 1)} onPress={() => toggleDay(i + 1)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {PRESETS.map((p) => (
          <Chip key={p.label} label={p.label} selected={values.days.join() === p.days.join()} onPress={() => set('days', p.days)} />
        ))}
      </View>
      {errors.days && (
        <Text variant="small" color="danger">
          {errors.days}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="From" placeholder="18:00" value={values.startTime} onChangeText={(v) => set('startTime', v)} onBlur={() => { set('startTime', normaliseTime(values.startTime)); check('startTime'); }} error={errors.startTime} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Until" placeholder="23:00" value={values.endTime} onChangeText={(v) => set('endTime', v)} onBlur={() => { set('endTime', normaliseTime(values.endTime)); check('endTime'); }} error={errors.endTime} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
      </View>
      <Text variant="smallStrong" color="textMuted">
        Price change
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label="Percent" selected={values.adjustType === 'percent'} onPress={() => set('adjustType', 'percent')} />
        <Chip label="Fixed hourly price" selected={values.adjustType === 'fixed'} onPress={() => set('adjustType', 'fixed')} />
      </View>
      <Input
        label={values.adjustType === 'percent' ? 'Change (%)' : 'Hourly price (PKR)'}
        value={values.adjustValue}
        onChangeText={(v) => set('adjustValue', v)}
        onBlur={() => check('adjustValue')}
        error={errors.adjustValue}
        keyboardType="numbers-and-punctuation"
        maxLength={8}
        hint={values.adjustType === 'percent' ? 'e.g. 20 for 20% more at peak, -15 for 15% off' : undefined}
      />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label={rule ? 'Save rule' : 'Add rule'} loading={form.busy} onPress={() => void form.submit()} testID="save-rule" />
    </Card>
  );
}

function RuleCard({ rule: r, onEdit }: { rule: PricingRule; onEdit: () => void }) {
  const toast = useToast();
  const toggle = useToggleRule();
  const remove = useDeleteRule();
  const confirmDelete = () =>
    Alert.alert(`Delete “${r.name}”?`, 'Slots it already priced keep their price until you apply the rules again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => remove.mutate(r.id, { onSuccess: () => toast('Rule deleted.'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {r.name}
        </Text>
        <Badge label={describeAdjust(r)} tone={r.adjustType === 'percent' && r.adjustValue < 0 ? 'info' : 'brand'} />
      </View>
      <Text variant="small" color="textMuted">
        {describeDays(r.days)}, {formatTimeRange(r.startTime, r.endTime === '24:00' ? '00:00' : r.endTime)} · {r.courtName ?? 'Whole venue'}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge label={r.active ? 'On' : 'Off'} tone={r.active ? 'success' : 'neutral'} />
        <Badge label={`${r.openSlots} open ${r.openSlots === 1 ? 'slot' : 'slots'} priced by it`} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button label="Edit" variant="secondary" size="md" onPress={onEdit} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label={r.active ? 'Turn off' : 'Turn on'}
            variant="secondary"
            size="md"
            loading={toggle.isPending}
            onPress={() => toggle.mutate({ ruleId: r.id, active: !r.active }, { onError: (e) => toast(messageOf(e), 'error') })}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Delete" variant="danger" size="md" loading={remove.isPending} onPress={confirmDelete} />
        </View>
      </View>
    </Card>
  );
}

/** Peak and off-peak prices for one facility (?facilityId=): rules by weekday and hours, for a court or the whole venue. */
export default function PricingScreen() {
  const { facilityId = '' } = useLocalSearchParams<{ facilityId: string }>();
  const toast = useToast();
  const facility = useOwnFacility(facilityId);
  const courts = useOwnCourts();
  const rules = usePricingRules(facilityId);
  const apply = useApplyRules();
  const [editing, setEditing] = useState<PricingRule | 'new' | null>(null);
  const failed = facility.error ?? courts.error ?? rules.error;
  const mine = courts.data?.filter((c) => c.ground_id === facilityId);

  const confirmApply = () =>
    Alert.alert('Re-price open slots?', 'Every open, upcoming slot gets the price its rules give now. Booked slots keep the price they were booked at.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Apply',
        onPress: () =>
          apply.mutate(facilityId, {
            onSuccess: ({ updated }) => toast(updated ? `${updated} open ${updated === 1 ? 'slot was' : 'slots were'} re-priced.` : 'All open slots already have the right price.'),
            onError: (e) => toast(messageOf(e), 'error'),
          }),
      },
    ]);

  if (!facility.data || !mine || !rules.data)
    return <Screen>{failed ? <ErrorState error={failed} onRetry={() => void Promise.all([facility.refetch(), courts.refetch(), rules.refetch()])} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={rules.refetch}>
      <Stack.Screen options={{ title: `Pricing · ${facility.data.name}` }} />
      <Text color="textMuted">Rules change the price of slots in their hours. New slots get it at once; tap “Apply to open slots” for slots you already made.</Text>
      {editing ? (
        <RuleForm key={editing === 'new' ? 'new' : editing.id} facilityId={facilityId} courts={mine} rule={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label="Add rule" size="md" onPress={() => setEditing('new')} testID="add-rule" />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Apply to open slots" variant="secondary" size="md" loading={apply.isPending} disabled={!rules.data.length} onPress={confirmApply} testID="apply-rules" />
          </View>
        </View>
      )}
      {rules.data.length ? (
        rules.data.map((r) => <RuleCard key={r.id} rule={r} onEdit={() => setEditing(r)} />)
      ) : (
        <EmptyState icon={Tags} title="No pricing rules" message="Add a peak rule (e.g. +20% on weekday evenings) or an off-peak discount." />
      )}
    </Screen>
  );
}
