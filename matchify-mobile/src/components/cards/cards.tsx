import { Image } from 'expo-image';
import { router } from 'expo-router';
import { CalendarDays, MapPin, Star, UserRound, Users, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { Booking, BookingStatus, Facility, MatchSummary } from '@/api/types';
import { Badge, Card, type Tone } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatKm, formatPKR, formatTime, formatTimeRange } from '@/lib/format';
import { sportImage } from '@/lib/sportImages';
import { useTheme } from '@/theme/ThemeProvider';

/** An icon and a line of text. */
export function Meta({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Icon size={15} color={colors.textFaint} />
      <Text variant="small" color="textMuted" style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}

export function Rating({ rating, count }: { rating: number; count: number }) {
  const { colors } = useTheme();
  if (!count) return <Badge label="New" tone="info" />;
  return (
    <View accessible accessibilityLabel={`Rated ${rating.toFixed(1)} out of 5 by ${count} players`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Star size={15} color={colors.brand} fill={colors.brand} />
      <Text variant="smallStrong">{rating.toFixed(1)}</Text>
      <Text variant="small" color="textFaint">
        ({count})
      </Text>
    </View>
  );
}

export function FacilityCard({ facility: f }: { facility: Facility }) {
  return (
    <Card onPress={() => router.push(`/facility/${f.id}`)} label={`${f.name}, ${f.area}, from ${formatPKR(f.startingPricePerHour)} per hour`} style={{ padding: 0, overflow: 'hidden' }}>
      <Image source={sportImage(f.sports[0]?.name)} style={{ height: 142, width: '100%' }} contentFit="cover" transition={150} />
      <View style={{ padding: 16, gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <Text variant="heading" style={{ flex: 1 }}>
            {f.name}
          </Text>
          <Rating rating={f.rating} count={f.reviewsCount} />
        </View>
        <Meta icon={MapPin}>
          {[f.area, f.region].filter(Boolean).join(', ')}
          {f.distanceKm !== undefined ? ` · ${formatKm(f.distanceKm)} away` : ''}
        </Meta>
        {f.nextSlot && (
          <Meta icon={CalendarDays}>
            Next free: {formatDay(f.nextSlot.date)}, {formatTime(f.nextSlot.startTime)}
          </Meta>
        )}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 2 }}>
          <Text variant="small" color="textFaint" numberOfLines={1} style={{ flex: 1 }}>
            {f.sports.map((s) => s.name).join(' · ')}
          </Text>
          <Text variant="strong" color="brand">
            {formatPKR(f.startingPricePerHour)}
            <Text variant="small" color="textFaint">
              {' '}
              /hr
            </Text>
          </Text>
        </View>
      </View>
    </Card>
  );
}

const bookingLabels: Record<BookingStatus, [string, Tone]> = {
  pending: ['Pending', 'warning'],
  confirmed: ['Confirmed', 'success'],
  completed: ['Completed', 'neutral'],
  cancelled: ['Cancelled', 'danger'],
};
export function BookingBadge({ status }: { status: BookingStatus }) {
  const [label, tone] = bookingLabels[status] ?? ['Unknown', 'neutral'];
  return <Badge label={label} tone={tone} />;
}

/** `venue`: as the facility sees it, with the player's name. */
export function BookingCard({ booking: b, venue }: { booking: Booking; venue?: boolean }) {
  return (
    <Card onPress={() => router.push(`/booking/${b.id}`)} label={`${b.facilityName}, ${formatDay(b.booking_date)} ${formatTime(b.start_time)}, ${b.status}`} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <Text variant="heading" style={{ flex: 1 }}>
          {venue ? b.player_name : b.facilityName}
        </Text>
        <BookingBadge status={b.status} />
      </View>
      <Meta icon={CalendarDays}>
        {formatDay(b.booking_date)} · {formatTimeRange(b.start_time, b.end_time)}
      </Meta>
      <Meta icon={MapPin}>{[venue && b.facilityName, b.courtName, b.sportName].filter(Boolean).join(' · ')}</Meta>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text variant="small" color="textFaint">
          {b.reference}
        </Text>
        <Text variant="strong">{formatPKR(b.total_amount)}</Text>
      </View>
    </Card>
  );
}

export function MatchCard({ match: m }: { match: MatchSummary }) {
  const badge: [string, Tone] =
    m.lifecycle === 'cancelled'
      ? ['Cancelled', 'danger']
      : m.lifecycle === 'completed'
        ? ['Played', 'neutral']
        : m.relation === 'organizer'
          ? ['Organizer', 'brand']
          : m.relation === 'player'
            ? ['Playing', 'success']
            : m.relation === 'requested'
              ? ['Requested', 'warning']
              : m.spotsLeft > 0
                ? [`${m.spotsLeft} ${m.spotsLeft === 1 ? 'spot' : 'spots'} left`, 'brand']
                : ['Full', 'neutral'];
  return (
    <Card onPress={() => router.push(`/match/${m.id}`)} label={`${m.title}, ${m.sportName}, ${formatDay(m.date)} ${formatTime(m.startTime)}, ${badge[0]}`} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text variant="overline" color="brand">
            {m.sportName} · {m.skillLevel}
          </Text>
          <Text variant="heading">{m.title}</Text>
        </View>
        <Badge label={badge[0]} tone={badge[1]} />
      </View>
      <Meta icon={CalendarDays}>
        {formatDay(m.date)} · {formatTimeRange(m.startTime, m.endTime)}
      </Meta>
      <Meta icon={MapPin}>{[m.facilityName, m.area].filter(Boolean).join(', ')}</Meta>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        <View style={{ flex: 1 }}>
          <Meta icon={UserRound}>{m.organizerName}</Meta>
        </View>
        <View style={{ flex: 1 }}>
          <Meta icon={Users}>
            {m.playersCount}/{m.maxPlayers} players
          </Meta>
        </View>
      </View>
    </Card>
  );
}

/** Numbers in a two-column grid. */
export function Stats({ items }: { items: { label: string; value: string | number }[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {items.map((item) => (
        <Card key={item.label} style={{ flexBasis: '46%', flexGrow: 1, paddingVertical: 13 }}>
          <Text variant="stat" numberOfLines={1} adjustsFontSizeToFit>
            {item.value}
          </Text>
          <Text variant="small" color="textFaint">
            {item.label}
          </Text>
        </Card>
      ))}
    </View>
  );
}
