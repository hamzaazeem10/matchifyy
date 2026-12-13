import { router } from 'expo-router';
import { View } from 'react-native';
import { useCreateTournament } from '@/api/community';
import { useOwnCourts, useOwnFacilities, type OwnCourt, type OwnFacility } from '@/api/owner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { sizesFor, tournamentSchema } from '@/lib/communityValidation';
import { pkDate } from '@/lib/format';
import { useForm } from '@/lib/useForm';

/** Sports a venue can host: those with an active court there (the server checks this too). */
const hostableSports = (facility: OwnFacility | undefined, courts: OwnCourt[]) => {
  if (!facility) return [];
  const active = new Set(courts.filter((c) => c.ground_id === facility.id && c.status === 'active').map((c) => c.sport_id));
  return facility.sports.filter((s) => active.has(s.id));
};

function TournamentForm({ facilities, courts }: { facilities: OwnFacility[]; courts: OwnCourt[] }) {
  const toast = useToast();
  const create = useCreateTournament();
  const today = pkDate(0);
  const form = useForm({
    schema: tournamentSchema(today),
    initial: {
      facilityId: facilities.length === 1 ? facilities[0]!.id : '',
      sportId: '',
      name: '',
      format: 'knockout' as 'knockout' | 'league',
      maxTeams: 8,
      startDate: pkDate(7),
      endDate: pkDate(9),
      description: '',
    },
    serverFields: { name: 'name', sportId: 'sportId', facilityId: 'facilityId', startDate: 'startDate', endDate: 'endDate', maxTeams: 'maxTeams' },
    onSubmit: async (v) => {
      const t = await create.mutateAsync({ ...v, description: v.description || undefined });
      toast(`${t.name} is open for registration.`);
      router.replace(`/tournament/${t.id}`);
    },
  });
  const { values, errors, set, check } = form;
  const facility = facilities.find((f) => f.id === values.facilityId);
  const sports = hostableSports(facility, courts);
  const sizes = sizesFor(values.format);
  const pickFacility = (id: string) => {
    set('facilityId', id);
    set('sportId', '');
  };
  const pickFormat = (format: 'knockout' | 'league') => {
    set('format', format);
    if (!sizesFor(format).includes(values.maxTeams)) set('maxTeams', sizesFor(format)[1]!);
  };
  const problem = (key: keyof typeof errors) =>
    errors[key] && (
      <Text variant="small" color="danger">
        {errors[key]}
      </Text>
    );
  return (
    <View style={{ gap: 16 }}>
      <Text variant="smallStrong" color="textMuted">
        Venue
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {facilities.map((f) => (
          <Chip key={f.id} label={f.name} selected={values.facilityId === f.id} onPress={() => pickFacility(f.id)} />
        ))}
      </View>
      {problem('facilityId')}
      {facility && (
        <>
          <Text variant="smallStrong" color="textMuted">
            Sport
          </Text>
          {sports.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {sports.map((s) => (
                <Chip key={s.id} label={s.name} selected={values.sportId === s.id} onPress={() => set('sportId', s.id)} />
              ))}
            </View>
          ) : (
            <Notice tone="info">{facility.name} has no active court yet. Add one from the Venues tab first.</Notice>
          )}
          {problem('sportId')}
        </>
      )}
      <Input label="Tournament name" value={values.name} onChangeText={(v) => set('name', v)} onBlur={() => check('name')} error={errors.name} maxLength={60} autoCapitalize="words" />
      <Text variant="smallStrong" color="textMuted">
        Format
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label="Knockout" selected={values.format === 'knockout'} onPress={() => pickFormat('knockout')} />
        <Chip label="League" selected={values.format === 'league'} onPress={() => pickFormat('league')} />
      </View>
      <Text variant="small" color="textFaint">
        {values.format === 'league' ? 'Everyone plays everyone once: 3 points a win, 1 a draw.' : 'Single elimination: winners move on, a game needs a winner.'}
      </Text>
      <Text variant="smallStrong" color="textMuted">
        Teams
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {sizes.map((n) => (
          <Chip key={n} label={String(n)} selected={values.maxTeams === n} onPress={() => set('maxTeams', n)} />
        ))}
      </View>
      {problem('maxTeams')}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="Starts" value={values.startDate} onChangeText={(v) => set('startDate', v)} onBlur={() => check('startDate')} error={errors.startDate} keyboardType="numbers-and-punctuation" maxLength={10} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Ends" value={values.endDate} onChangeText={(v) => set('endDate', v)} onBlur={() => check('endDate')} error={errors.endDate} keyboardType="numbers-and-punctuation" maxLength={10} />
        </View>
      </View>
      <Input label="About it (optional)" value={values.description} onChangeText={(v) => set('description', v)} error={errors.description} multiline maxLength={500} />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Open registration" loading={form.busy} onPress={() => void form.submit()} testID="save-tournament" />
    </View>
  );
}

/** Owners host a tournament at one of their approved, open venues. */
export default function NewTournament() {
  const facilities = useOwnFacilities();
  const courts = useOwnCourts();
  const failed = facilities.error ?? courts.error;
  const open = facilities.data?.filter((f) => f.approvalStatus === 'approved' && f.status === 'active');
  return (
    <Screen>
      {open && courts.data ? (
        open.length ? (
          <TournamentForm facilities={open} courts={courts.data} />
        ) : (
          <Notice tone="info">You need an approved, open venue to host a tournament.</Notice>
        )
      ) : failed ? (
        <ErrorState error={failed} onRetry={() => void Promise.all([facilities.refetch(), courts.refetch()])} />
      ) : (
        <LoadingCards height={70} />
      )}
    </Screen>
  );
}
