import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Alert, View } from 'react-native';
import { courtStatusLabels, useOwnCourts, useOwnFacility, useSaveCourt, useSetCourtStatus, type CourtStatus, type OwnCourt, type OwnFacility } from '@/api/owner';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip, Group, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';
import { courtSchema } from '@/lib/venueValidation';
import { SearchX } from 'lucide-react-native';

const STATUSES: CourtStatus[] = ['active', 'maintenance', 'inactive'];

/** Active, under maintenance or inactive. The server refuses while the court has upcoming bookings. */
function CourtStatusPicker({ court }: { court: OwnCourt }) {
  const toast = useToast();
  const setStatus = useSetCourtStatus();
  const change = (status: CourtStatus) => {
    if (status === court.status || setStatus.isPending) return;
    const go = () => setStatus.mutate({ courtId: court.id, status }, { onSuccess: () => toast(`${court.name}: ${courtStatusLabels[status]}.`), onError: (e) => toast(messageOf(e), 'error') });
    if (status === 'active') return go();
    Alert.alert(`Set ${court.name} to ${courtStatusLabels[status].toLowerCase()}?`, 'Players can’t book it, and no new slots can be made for it, until it is active again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Change', style: 'destructive', onPress: go },
    ]);
  };
  return (
    <Group title="Court status">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 14 }}>
        {STATUSES.map((s) => (
          <Chip key={s} label={courtStatusLabels[s]} selected={court.status === s} onPress={() => change(s)} />
        ))}
      </View>
    </Group>
  );
}

function CourtForm({ facility, court }: { facility: OwnFacility; court?: OwnCourt }) {
  const toast = useToast();
  const save = useSaveCourt();
  const form = useForm({
    schema: courtSchema,
    initial: {
      name: court?.name ?? '',
      sportId: court?.sport_id ?? (facility.sports.length === 1 ? facility.sports[0]!.id : ''),
      courtType: court?.surface_type ?? '',
      isIndoor: court ? (court.is_indoor ? 'indoor' : 'outdoor') : ('' as string),
      capacity: court?.capacity?.toString() ?? '',
      pricePerHour: court ? String(court.base_price_per_hour) : '',
      description: court?.description ?? '',
    },
    serverFields: { name: 'name', sportId: 'sportId', courtType: 'courtType', isIndoor: 'isIndoor', capacity: 'capacity', pricePerHour: 'pricePerHour', description: 'description' },
    onSubmit: async (v) => {
      await save.mutateAsync({ courtId: court?.id, input: { ...v, facilityId: facility.id, status: court?.status ?? 'active' } });
      toast(court ? 'Court saved.' : `${v.name} added. Create slots for it next.`);
      router.back();
    },
  });
  const { values, errors, set, check } = form;
  return (
    <View style={{ gap: 16 }}>
      <Input label="Court name" value={values.name} onChangeText={(v) => set('name', v)} onBlur={() => check('name')} error={errors.name} maxLength={100} hint="e.g. Court A" />
      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          Sport
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {facility.sports.map((s) => (
            <Chip key={s.id} label={s.name} selected={values.sportId === s.id} onPress={() => set('sportId', s.id)} />
          ))}
        </View>
        {errors.sportId && (
          <Text variant="small" color="danger">
            {errors.sportId}
          </Text>
        )}
      </View>
      <Input label="Surface" value={values.courtType} onChangeText={(v) => set('courtType', v)} onBlur={() => check('courtType')} error={errors.courtType} maxLength={50} hint="e.g. Artificial turf, Wooden, Synthetic" />
      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          Indoor or outdoor
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Chip label="Indoor" selected={values.isIndoor === 'indoor'} onPress={() => set('isIndoor', 'indoor')} />
          <Chip label="Outdoor" selected={values.isIndoor === 'outdoor'} onPress={() => set('isIndoor', 'outdoor')} />
        </View>
        {errors.isIndoor && (
          <Text variant="small" color="danger">
            {errors.isIndoor}
          </Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="Players" value={values.capacity} onChangeText={(v) => set('capacity', v)} onBlur={() => check('capacity')} error={errors.capacity} keyboardType="number-pad" maxLength={4} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Price per hour (PKR)" value={values.pricePerHour} onChangeText={(v) => set('pricePerHour', v)} onBlur={() => check('pricePerHour')} error={errors.pricePerHour} keyboardType="number-pad" maxLength={7} />
        </View>
      </View>
      <Input label="Notes (optional)" value={values.description} onChangeText={(v) => set('description', v)} error={errors.description} multiline maxLength={2000} />
      {court && <Text variant="small" color="textFaint">A new price applies to slots you create from now on. Existing slots keep their price.</Text>}
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label={court ? 'Save court' : 'Add court'} loading={form.busy} onPress={() => void form.submit()} testID="save-court" />
    </View>
  );
}

/** Add a court to a facility (?facilityId=), or edit one (&id=). */
export default function CourtFormScreen() {
  const { facilityId = '', id = '' } = useLocalSearchParams<{ facilityId: string; id?: string }>();
  const facility = useOwnFacility(facilityId);
  const courts = useOwnCourts();
  const court = id ? courts.data?.find((c) => c.id === id && c.ground_id === facilityId) : undefined;
  const failed = facility.error ?? courts.error;
  let body;
  if (facility.data && courts.data) {
    body =
      id && !court ? (
        <EmptyState icon={SearchX} title="Court not found" message="It may have been removed." />
      ) : (
        <>
          {court && <CourtStatusPicker court={court} />}
          <CourtForm facility={facility.data} court={court} />
        </>
      );
  } else if (failed) {
    body = <ErrorState error={failed} onRetry={() => void (facility.error ? facility.refetch() : courts.refetch())} />;
  } else body = <LoadingCards height={70} />;
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit court' : 'New court' }} />
      {body}
    </Screen>
  );
}
