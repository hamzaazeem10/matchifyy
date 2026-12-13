import { router } from 'expo-router';
import { CalendarX } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useOwnCourts, useOwnSlots, type OwnCourt, type OwnSlot } from '@/api/owner';
import { useDayBookings } from '@/api/ownerBusiness';
import type { Booking } from '@/api/types';
import { useUser } from '@/auth/session';
import { BookingBadge } from '@/components/cards/cards';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { DayStrip, nextDays } from '@/components/venue/DayStrip';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { ownsVenues } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';

// Yesterday (to mark late attendance) through two weeks ahead.
const DAYS = nextDays(15, -1);

type DayBooking = Booking & { slot_id: string; court_id: string };

function SlotLine({ slot, booking, showMoney, last }: { slot: OwnSlot; booking?: DayBooking; showMoney: boolean; last: boolean }) {
  const { colors } = useTheme();
  const time = formatTimeRange(slot.start_time, slot.end_time);
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="strong">{time}</Text>
        <Text variant="small" color="textFaint">
          {booking ? booking.player_name : slot.status === 'blocked' ? 'Blocked' : 'Free'}
          {showMoney && !booking && slot.status === 'available' ? ` · ${formatPKR(slot.price)}` : ''}
        </Text>
      </View>
      {booking ? <BookingBadge status={booking.status} /> : <Badge label={slot.status === 'blocked' ? 'Blocked' : 'Free'} tone={slot.status === 'blocked' ? 'neutral' : 'success'} />}
    </View>
  );
  if (!booking) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${time}, ${booking.player_name}`} onPress={() => router.push(`/booking/${booking.id}`)}>
      {body}
    </Pressable>
  );
}

function CourtDay({ court, slots, bookings, showMoney }: { court: OwnCourt; slots: OwnSlot[]; bookings: DayBooking[]; showMoney: boolean }) {
  const mine = slots.filter((s) => s.court_id === court.id).sort((a, b) => a.start_time.localeCompare(b.start_time));
  // The live booking of a slot (a cancelled one leaves the slot free again).
  const bySlot = new Map<string, DayBooking>();
  for (const b of bookings) if (b.court_id === court.id && (b.status !== 'cancelled' || !bySlot.has(b.slot_id))) bySlot.set(b.slot_id, b);
  const booked = mine.filter((s) => s.status === 'booked').length;
  return (
    <Group title={`${court.name} · ${court.sport.name}${mine.length ? ` · ${booked}/${mine.length} booked` : ''}`}>
      {mine.length ? (
        mine.map((s, i) => <SlotLine key={s.id} slot={s} booking={s.status === 'booked' ? bySlot.get(s.id) : undefined} showMoney={showMoney} last={i === mine.length - 1} />)
      ) : (
        <View style={{ padding: 14 }}>
          <Text variant="small" color="textFaint">
            No slots this day.
          </Text>
        </View>
      )}
    </Group>
  );
}

/**
 * Owners and front-desk staff: every court's day at the venues they run or work at (the API lists nothing else).
 * Staff see who is booked and when, never money figures.
 */
export default function Schedule() {
  const { role } = useUser();
  const showMoney = ownsVenues(role);
  const [date, setDate] = useState(DAYS[1]!);
  const courts = useOwnCourts();
  const slots = useOwnSlots(date);
  const bookings = useDayBookings(date);
  const failed = courts.error ?? slots.error ?? bookings.error;
  const refetch = () => Promise.all([courts.refetch(), slots.refetch(), bookings.refetch()]);
  const active = courts.data?.filter((c) => c.status === 'active' || slots.data?.some((s) => s.court_id === c.id));

  return (
    <Screen top onRefresh={refetch}>
      <PageTitle title="Schedule" subtitle={formatDay(date)} />
      <DayStrip days={DAYS} date={date} onChange={setDate} />
      {active && slots.data && bookings.data ? (
        active.length ? (
          active.map((c) => <CourtDay key={c.id} court={c} slots={slots.data} bookings={bookings.data.data} showMoney={showMoney} />)
        ) : (
          <Card>
            <EmptyState icon={CalendarX} title="No courts yet" message={showMoney ? 'Add courts from the Venues tab.' : 'Your venue has no courts yet.'} />
          </Card>
        )
      ) : failed ? (
        <ErrorState error={failed} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
