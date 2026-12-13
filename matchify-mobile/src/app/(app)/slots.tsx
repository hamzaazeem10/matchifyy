import { useLocalSearchParams } from 'expo-router';
import { CalendarX } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { messageOf } from '@/api/http';
import { useBulkSlots, useCreateSlot, useDeleteSlot, useOwnCourts, useOwnSlots, useSetSlotStatus, type OwnCourt, type OwnSlot } from '@/api/owner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Group, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { dayParts, formatDay, formatPKR, formatTimeRange, pkDate } from '@/lib/format';
import { useForm } from '@/lib/useForm';
import { addDays, bulkCount, bulkSchema, normaliseTime, SLOT_LENGTHS, slotSchema } from '@/lib/venueValidation';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

const DAYS = Array.from({ length: 21 }, (_, i) => pkDate(i));
const RANGES = [1, 7, 14, 30];

function DayStrip({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
      {DAYS.map((d) => {
        const selected = d === date;
        const { weekday, day } = dayParts(d);
        return (
          <Pressable
            key={d}
            accessibilityRole="button"
            accessibilityLabel={formatDay(d)}
            accessibilityState={{ selected }}
            onPress={() => onChange(d)}
            style={{ width: 56, paddingVertical: 9, alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: selected ? colors.brand : colors.border, backgroundColor: selected ? colors.brand : colors.surface }}
          >
            <Text variant="small" maxFontSizeMultiplier={1.2} color={selected ? 'onBrand' : 'textFaint'}>
              {weekday}
            </Text>
            <Text variant="heading" accessibilityRole="text" maxFontSizeMultiplier={1.2} color={selected ? 'onBrand' : 'text'}>
              {day}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const statusTone = { available: 'success', booked: 'brand', blocked: 'neutral' } as const;
const statusLabel = { available: 'Free', booked: 'Booked', blocked: 'Blocked' } as const;

function SlotRow({ slot, last }: { slot: OwnSlot; last: boolean }) {
  const { colors } = useTheme();
  const toast = useToast();
  const setStatus = useSetSlotStatus();
  const remove = useDeleteSlot();
  const busy = setStatus.isPending || remove.isPending;
  const time = formatTimeRange(slot.start_time, slot.end_time);
  const confirmDelete = () =>
    Alert.alert('Delete this slot?', `${time} will no longer be offered to players.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => remove.mutate(slot.id, { onSuccess: () => toast('Slot deleted.'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <View style={{ padding: 14, gap: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="strong">{time}</Text>
          <Text variant="small" color="textFaint">
            {formatPKR(slot.price)}
            {slot.pricing_rule ? ` · ${slot.pricing_rule.name} (base ${formatPKR(slot.base_price ?? slot.price)})` : ''}
          </Text>
        </View>
        <Badge label={statusLabel[slot.status]} tone={statusTone[slot.status]} />
      </View>
      {slot.status !== 'booked' ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button
              label={slot.status === 'blocked' ? 'Unblock' : 'Block'}
              variant="secondary"
              size="md"
              disabled={busy}
              loading={setStatus.isPending}
              onPress={() =>
                setStatus.mutate(
                  { slotId: slot.id, status: slot.status === 'blocked' ? 'available' : 'blocked' },
                  { onSuccess: (s) => toast(s.status === 'blocked' ? 'Slot blocked. Players can’t book it.' : 'Slot is open for booking again.'), onError: (e) => toast(messageOf(e), 'error') },
                )
              }
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="Delete" variant="danger" size="md" disabled={busy} loading={remove.isPending} onPress={confirmDelete} />
          </View>
        </View>
      ) : (
        <Text variant="small" color="textFaint">
          Booked slots are managed from Bookings.
        </Text>
      )}
    </View>
  );
}

function OneSlot({ court, date, onDone }: { court: OwnCourt; date: string; onDone: () => void }) {
  const toast = useToast();
  const create = useCreateSlot();
  const form = useForm({
    schema: slotSchema,
    initial: { start: '', end: '', price: String(court.base_price_per_hour) },
    serverFields: { start_time: 'start', end_time: 'end', price: 'price' },
    onSubmit: async (v) => {
      const slot = await create.mutateAsync({ court_id: court.id, date, start_time: v.start, end_time: v.end, price: v.price });
      toast(`Slot added: ${formatTimeRange(slot.start_time, slot.end_time)}, ${formatPKR(slot.price)}.`);
      onDone();
    },
  });
  const { values, errors, set, check } = form;
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="Start" placeholder="18:00" value={values.start} onChangeText={(v) => set('start', v)} onBlur={() => { set('start', normaliseTime(values.start)); check('start'); }} error={errors.start} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="End" placeholder="19:00" value={values.end} onChangeText={(v) => set('end', v)} onBlur={() => { set('end', normaliseTime(values.end)); check('end'); }} error={errors.end} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
      </View>
      <Input label="Price (PKR)" value={values.price} onChangeText={(v) => set('price', v)} onBlur={() => check('price')} error={errors.price} keyboardType="number-pad" maxLength={7} hint="Your peak or off-peak pricing rules may adjust it." />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label={`Add slot on ${formatDay(date)}`} loading={form.busy} onPress={() => void form.submit()} testID="save-slot" />
    </View>
  );
}

function ManySlots({ court, date, onDone }: { court: OwnCourt; date: string; onDone: () => void }) {
  const toast = useToast();
  const bulk = useBulkSlots();
  const form = useForm({
    schema: bulkSchema,
    initial: { start: '08:00', end: '23:00', length: 60, days: 7, price: String(court.base_price_per_hour) },
    serverFields: { start_time: 'start', end_time: 'end', duration_minutes: 'length', price: 'price' },
    onSubmit: async (v) => {
      const { created, skipped } = await bulk.mutateAsync({
        court_id: court.id,
        start_date: date,
        end_date: addDays(date, v.days - 1),
        start_time: v.start,
        end_time: v.end,
        duration_minutes: v.length,
        price: v.price,
      });
      toast(created ? `${created} ${created === 1 ? 'slot' : 'slots'} created${skipped ? `, ${skipped} skipped (already taken or passed)` : ''}.` : 'No new slots: those times already have slots or have passed.', created ? 'success' : 'info');
      onDone();
    },
  });
  const { values, errors, set, check } = form;
  const count = bulkCount(normaliseTime(values.start), normaliseTime(values.end), values.length, values.days);
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="From" value={values.start} onChangeText={(v) => set('start', v)} onBlur={() => { set('start', normaliseTime(values.start)); check('start'); }} error={errors.start} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Until" value={values.end} onChangeText={(v) => set('end', v)} onBlur={() => { set('end', normaliseTime(values.end)); check('end'); }} error={errors.end} keyboardType="numbers-and-punctuation" maxLength={5} />
        </View>
      </View>
      <Text variant="smallStrong" color="textMuted">
        Slot length
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {SLOT_LENGTHS.map((m) => (
          <Chip key={m} label={m < 60 ? `${m} min` : `${m / 60} h`} selected={values.length === m} onPress={() => set('length', m)} />
        ))}
      </View>
      <Text variant="smallStrong" color="textMuted">
        Days, starting {formatDay(date)}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {RANGES.map((d) => (
          <Chip key={d} label={d === 1 ? 'Just this day' : `${d} days`} selected={values.days === d} onPress={() => set('days', d)} />
        ))}
      </View>
      {errors.days && (
        <Text variant="small" color="danger">
          {errors.days}
        </Text>
      )}
      <Input label="Price per slot (PKR)" value={values.price} onChangeText={(v) => set('price', v)} onBlur={() => check('price')} error={errors.price} keyboardType="number-pad" maxLength={7} />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label={count ? `Create up to ${count} slots` : 'Create slots'} loading={form.busy} onPress={() => void form.submit()} testID="save-bulk" />
      <Text variant="small" color="textFaint">
        Times that already have a slot, or have passed, are skipped.
      </Text>
    </View>
  );
}

function AddSlots({ court, date }: { court: OwnCourt; date: string }) {
  const [mode, setMode] = useState<'closed' | 'one' | 'many'>('closed');
  if (court.status !== 'active') return <Notice tone="info">{court.name} isn’t active, so new slots can’t be made for it.</Notice>;
  if (mode === 'closed')
    return (
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button label="Add one slot" variant="secondary" size="md" onPress={() => setMode('one')} testID="add-one" />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Add many" size="md" onPress={() => setMode('many')} testID="add-many" />
        </View>
      </View>
    );
  const done = () => setMode('closed');
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">{mode === 'one' ? 'New slot' : 'Many slots at once'}</Text>
        <Button label="Close" variant="ghost" size="md" onPress={done} />
      </View>
      {mode === 'one' ? <OneSlot court={court} date={date} onDone={done} /> : <ManySlots court={court} date={date} onDone={done} />}
    </Card>
  );
}

/** One facility's slots (?facilityId=), per court and day: add, block, unblock and delete free ones. */
export default function SlotsScreen() {
  const { facilityId = '' } = useLocalSearchParams<{ facilityId: string }>();
  const [date, setDate] = useState(DAYS[0]!);
  const courts = useOwnCourts();
  const mine = courts.data?.filter((c) => c.ground_id === facilityId) ?? [];
  const [courtId, setCourtId] = useState<string | null>(null);
  const court = mine.find((c) => c.id === courtId) ?? mine.find((c) => c.status === 'active') ?? mine[0];
  const slots = useOwnSlots(date);
  const list = slots.data?.filter((s) => s.court_id === court?.id).sort((a, b) => a.start_time.localeCompare(b.start_time));

  if (!courts.data) return <Screen>{courts.error ? <ErrorState error={courts.error} onRetry={() => void courts.refetch()} /> : <LoadingCards />}</Screen>;
  if (!court) return <Screen><EmptyState icon={CalendarX} title="No courts yet" message="Add a court to this facility first." /></Screen>;
  return (
    <Screen onRefresh={slots.refetch}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
        {mine.map((c) => (
          <Chip key={c.id} label={c.name} selected={c.id === court.id} onPress={() => setCourtId(c.id)} />
        ))}
      </ScrollView>
      <DayStrip date={date} onChange={setDate} />
      <AddSlots key={`${court.id}-${date}`} court={court} date={date} />
      {list ? (
        list.length ? (
          <Group title={`${court.name}, ${formatDay(date)}`}>
            {list.map((s, i) => (
              <SlotRow key={s.id} slot={s} last={i === list.length - 1} />
            ))}
          </Group>
        ) : (
          <Card>
            <EmptyState icon={CalendarX} title="No slots this day" message="Add slots so players can book this court." />
          </Card>
        )
      ) : slots.error ? (
        <ErrorState error={slots.error} onRetry={() => void slots.refetch()} />
      ) : (
        <LoadingCards count={2} height={80} />
      )}
    </Screen>
  );
}
