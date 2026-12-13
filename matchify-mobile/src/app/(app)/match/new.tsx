import { router, useLocalSearchParams } from 'expo-router';
import { CalendarX } from 'lucide-react-native';
import { View } from 'react-native';
import { z } from 'zod';
import { SKILL_LEVELS, useCreateMatch, useEligibleBookings } from '@/api/people';
import type { Booking } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatTimeRange } from '@/lib/format';
import { useForm } from '@/lib/useForm';

const bucket = (time: string) => (Number(time.slice(0, 2)) < 12 ? 'Morning' : Number(time.slice(0, 2)) < 17 ? 'Afternoon' : 'Evening');

function MatchForm({ options, initialId }: { options: { booking: Booking; maxCapacity: number }[]; initialId?: string }) {
  const toast = useToast();
  const create = useCreateMatch();
  const first = options.find((o) => o.booking.id === initialId) ?? options[0]!;
  const titleFor = (b: Booking) => `${bucket(b.start_time)} ${b.sportName} at ${b.facilityName}`.slice(0, 60);
  const schema = z
    .object({
      bookingId: z.string().min(1, 'Choose a booking.'),
      title: z.string().trim().min(3, 'Give the match a title between 3 and 60 characters.').max(60, 'Give the match a title between 3 and 60 characters.'),
      skillLevel: z.enum(SKILL_LEVELS, { error: 'Choose a skill level.' }),
      maxPlayers: z.string().trim().regex(/^\d+$/, 'Enter a whole number of players.').transform(Number),
      description: z.string().trim().max(300, 'Keep the description under 300 characters.'),
    })
    .superRefine((v, ctx) => {
      const cap = options.find((o) => o.booking.id === v.bookingId)?.maxCapacity ?? 2;
      if (v.maxPlayers < 2 || v.maxPlayers > cap) ctx.addIssue({ code: 'custom', path: ['maxPlayers'], message: `Players must be between 2 and ${cap}, the most this court holds.` });
    });
  const form = useForm({
    schema,
    initial: { bookingId: first.booking.id, title: titleFor(first.booking), skillLevel: 'Intermediate' as string, maxPlayers: String(first.maxCapacity), description: '' },
    serverFields: { title: 'title', skillLevel: 'skillLevel', maxPlayers: 'maxPlayers', description: 'description' },
    onSubmit: async (v) => {
      const m = await create.mutateAsync(v);
      toast('Your match is open. Players nearby who fit will hear about it.');
      router.replace(`/match/${m.id}`);
    },
  });
  const { values, errors, set, check } = form;
  const pick = (o: { booking: Booking; maxCapacity: number }) => {
    set('bookingId', o.booking.id);
    set('title', titleFor(o.booking));
    set('maxPlayers', String(o.maxCapacity));
  };
  return (
    <View style={{ gap: 16 }}>
      <Text variant="smallStrong" color="textMuted">
        Your booking
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map((o) => (
          <Chip key={o.booking.id} label={`${formatDay(o.booking.booking_date)}, ${formatTimeRange(o.booking.start_time, o.booking.end_time)} · ${o.booking.courtName}`} selected={values.bookingId === o.booking.id} onPress={() => pick(o)} />
        ))}
      </View>
      <Input label="Title" value={values.title} onChangeText={(v) => set('title', v)} onBlur={() => check('title')} error={errors.title} maxLength={60} />
      <Text variant="smallStrong" color="textMuted">
        Skill level
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {SKILL_LEVELS.map((s) => (
          <Chip key={s} label={s} selected={values.skillLevel === s} onPress={() => set('skillLevel', s)} />
        ))}
      </View>
      <Input label="Players in total (you included)" value={values.maxPlayers} onChangeText={(v) => set('maxPlayers', v)} onBlur={() => check('maxPlayers')} error={errors.maxPlayers} keyboardType="number-pad" maxLength={2} />
      <Input label="Anything players should know? (optional)" value={values.description} onChangeText={(v) => set('description', v)} error={errors.description} multiline maxLength={300} />
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Open match" loading={form.busy} onPress={() => void form.submit()} testID="save-match" />
    </View>
  );
}

/** Players: open a match from one of their upcoming bookings (?bookingId= to start from one). */
export default function NewMatch() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  const { data, error, refetch } = useEligibleBookings();
  return (
    <Screen>
      {data ? (
        data.length ? (
          <>
            {bookingId && !data.some((o) => o.booking.id === bookingId) && <Notice tone="info">That booking can’t host a match: it already has one, or it has started.</Notice>}
            <MatchForm options={data} initialId={bookingId} />
          </>
        ) : (
          <EmptyState icon={CalendarX} title="No booking to use" message="Book a court first. Each upcoming booking can host one match." action={{ label: 'Find a court', onPress: () => router.navigate('/discover') }} />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards height={70} />
      )}
    </Screen>
  );
}
