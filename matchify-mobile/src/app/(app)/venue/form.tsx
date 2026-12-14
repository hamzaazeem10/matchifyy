import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Plus, Trash2 } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useSaveFacility, useOwnFacility, type OwnFacility } from '@/api/owner';
import { useSports } from '@/api/queries';
import type { Lighting, Sport } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useForm } from '@/lib/useForm';
import { useTheme } from '@/theme/ThemeProvider';
import { facilitySchema, LIGHTING, LISTED_AMENITIES } from '@/lib/venueValidation';

const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

function Choice<K extends string>({ title, options, value, onChange }: { title: string; options: Record<K, string>; value: K; onChange: (value: K) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="smallStrong" color="textMuted">
        {title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(Object.keys(options) as K[]).map((k) => (
          <Chip key={k} label={options[k]} selected={value === k} onPress={() => onChange(k)} />
        ))}
      </View>
    </View>
  );
}

function FacilityForm({ facility, sports }: { facility?: OwnFacility; sports: Sport[] }) {
  const { colors } = useTheme();
  const toast = useToast();
  const save = useSaveFacility();
  const form = useForm({
    schema: facilitySchema,
    initial: {
      name: facility?.name ?? '',
      description: facility?.description ?? '',
      address: facility?.address ?? '',
      city: facility?.city ?? '',
      phone: facility?.phone ?? '',
      email: facility?.email ?? '',
      latitude: facility?.latitude?.toString() ?? '',
      longitude: facility?.longitude?.toString() ?? '',
      sportIds: facility?.sports.map((s) => s.id) ?? ([] as string[]),
      amenities: (facility?.amenities ?? []).filter((a) => (LISTED_AMENITIES as string[]).includes(a)),
      lighting: (facility?.lighting ?? (facility?.amenities.includes('Floodlights') ? 'full' : 'none')) as Lighting,
      parkingAvailable: facility?.parkingAvailable ?? facility?.amenities.includes('Parking') ?? false,
      parkingSpaces: facility?.parkingSpaces?.toString() ?? '',
      equipment: (facility?.equipment ?? []).map((e) => ({ name: e.name, quantity: String(e.quantity) })),
    },
    serverFields: { name: 'name', description: 'description', address: 'address', city: 'city', phone: 'phone', email: 'email', latitude: 'latitude', longitude: 'longitude', sportIds: 'sportIds', sportId: 'sportIds', parkingSpaces: 'parkingSpaces', equipment: 'equipment' },
    onSubmit: async (v) => {
      const saved = await save.mutateAsync({ facilityId: facility?.id, input: { ...v, status: facility?.status ?? 'active' } });
      toast(
        !facility
          ? `${saved.name} was sent for approval. Add its courts while you wait.`
          : facility.approvalStatus === 'rejected'
            ? `${saved.name} was sent for review again.`
            : 'Facility saved.',
      );
      if (facility) router.back();
      else router.replace(`/venue/${saved.id}`);
    },
  });
  const { values, errors, set, check } = form;
  return (
    <View style={{ gap: 16 }}>
      {facility?.approvalStatus === 'rejected' && <Notice tone="info">Saving sends this facility to the admins for review again.</Notice>}
      <Input label="Facility name" value={values.name} onChangeText={(v) => set('name', v)} onBlur={() => check('name')} error={errors.name} maxLength={150} autoCapitalize="words" />
      <Input label="Address" value={values.address} onChangeText={(v) => set('address', v)} onBlur={() => check('address')} error={errors.address} maxLength={300} />
      <Input label="City or area" value={values.city} onChangeText={(v) => set('city', v)} onBlur={() => check('city')} error={errors.city} maxLength={100} hint="e.g. F-7, Islamabad" />
      <Input label="Phone" value={values.phone} onChangeText={(v) => set('phone', v)} onBlur={() => check('phone')} error={errors.phone} keyboardType="phone-pad" maxLength={20} />
      <Input label="Email" value={values.email} onChangeText={(v) => set('email', v)} onBlur={() => check('email')} error={errors.email} keyboardType="email-address" autoCapitalize="none" maxLength={255} />
      <Input label="About the facility (optional)" value={values.description} onChangeText={(v) => set('description', v)} error={errors.description} multiline maxLength={2000} />

      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          Sports offered
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {sports.map((s) => (
            <Chip key={s.id} label={s.name} selected={values.sportIds.includes(s.id)} onPress={() => set('sportIds', toggle(values.sportIds, s.id))} />
          ))}
        </View>
        {errors.sportIds && (
          <Text variant="small" color="danger">
            {errors.sportIds}
          </Text>
        )}
      </View>

      <Choice title="Floodlights" options={LIGHTING} value={values.lighting} onChange={(v) => set('lighting', v)} />
      <Choice title="Parking" options={{ no: 'No parking', yes: 'Parking available' }} value={values.parkingAvailable ? 'yes' : 'no'} onChange={(v) => set('parkingAvailable', v === 'yes')} />
      {values.parkingAvailable && (
        <Input label="Parking spaces (optional)" value={values.parkingSpaces} onChangeText={(v) => set('parkingSpaces', v)} onBlur={() => check('parkingSpaces')} error={errors.parkingSpaces} keyboardType="number-pad" maxLength={4} />
      )}

      <View style={{ gap: 10 }}>
        <Text variant="smallStrong" color="textMuted">
          Equipment players can use
        </Text>
        {values.equipment.map((row, i) => {
          const setRow = (patch: Partial<typeof row>) => set('equipment', values.equipment.map((r, x) => (x === i ? { ...r, ...patch } : r)));
          return (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
              <View style={{ flex: 1 }}>
                <Input label={`Item ${i + 1}`} value={row.name} onChangeText={(name) => setRow({ name })} maxLength={60} autoCapitalize="sentences" />
              </View>
              <View style={{ width: 92 }}>
                <Input label="How many" accessibilityLabel={`How many of item ${i + 1}`} value={row.quantity} onChangeText={(quantity) => setRow({ quantity })} keyboardType="number-pad" maxLength={4} />
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove item ${i + 1}`} hitSlop={6} onPress={() => set('equipment', values.equipment.filter((_, x) => x !== i))} style={{ height: 48, width: 40, alignItems: 'center', justifyContent: 'center' }}>
                <Trash2 size={19} color={colors.textMuted} />
              </Pressable>
            </View>
          );
        })}
        {errors.equipment && (
          <Text variant="small" color="danger">
            {errors.equipment}
          </Text>
        )}
        {values.equipment.length < 30 && <Button label="Add equipment" icon={Plus} variant="secondary" size="md" onPress={() => set('equipment', [...values.equipment, { name: '', quantity: '' }])} testID="add-equipment" />}
      </View>

      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          Other amenities
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LISTED_AMENITIES.map((a) => (
            <Chip key={a} label={a} selected={values.amenities.includes(a)} onPress={() => set('amenities', toggle(values.amenities, a))} />
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="Latitude (optional)" value={values.latitude} onChangeText={(v) => set('latitude', v)} onBlur={() => check('latitude')} error={errors.latitude} keyboardType="numbers-and-punctuation" maxLength={12} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Longitude (optional)" value={values.longitude} onChangeText={(v) => set('longitude', v)} onBlur={() => check('longitude')} error={errors.longitude} keyboardType="numbers-and-punctuation" maxLength={12} />
        </View>
      </View>
      <Text variant="small" color="textFaint">
        The map pin lets players find you in “near me” searches. Copy it from Google Maps (long-press the place).
      </Text>

      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label={facility ? 'Save changes' : 'Send for approval'} loading={form.busy} onPress={() => void form.submit()} testID="save-facility" />
    </View>
  );
}

/** New facility, or edit one (?id=). Only the owner's own facilities load; any other id is "not found". */
export default function FacilityFormScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const sports = useSports();
  const facility = useOwnFacility(id);
  const failed = sports.error ?? facility.error;
  const ready = sports.data && (!id || facility.data);
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit facility' : 'New facility' }} />
      {ready ? (
        <FacilityForm facility={facility.data} sports={sports.data!} />
      ) : failed ? (
        <ErrorState error={failed} onRetry={() => void (sports.error ? sports.refetch() : facility.refetch())} />
      ) : (
        <LoadingCards height={70} />
      )}
    </Screen>
  );
}
