import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Clock, MapPin, Phone } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { useVenueRivalries } from '@/api/ai';
import { useReviewVenue } from '@/api/people';
import { useAvailability, useFacility } from '@/api/queries';
import type { FacilityDetail } from '@/api/types';
import { useUser } from '@/auth/session';
import { Meta, Rating } from '@/components/cards/cards';
import { ReviewForm } from '@/components/people/ReviewForm';
import { Button } from '@/components/ui/Button';
import { VenueMap } from '@/components/map/VenueMap';
import { VenueDetails } from '@/components/venue/VenueDetails';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards, Skeleton } from '@/components/ui/States';
import { Badge, Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { dayParts, formatDay, formatPKR, formatTime, pkDate } from '@/lib/format';
import { isPlayer } from '@/lib/roles';
import { sportImage } from '@/lib/sportImages';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

function Availability({ facility, canBook }: { facility: FacilityDetail; canBook: boolean }) {
  const { colors } = useTheme();
  const days = Array.from({ length: Math.min(14, Math.max(1, facility.rules.advanceBookingDays + 1)) }, (_, i) => pkDate(i));
  const [date, setDate] = useState(days[0]!);
  const { data, error, refetch } = useAvailability(facility.id, date);
  const open = data?.filter((c) => c.slots.length > 0);
  return (
    <View style={{ gap: 12 }}>
      <Text variant="heading">Free times</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
        {days.map((d) => {
          const selected = d === date;
          const { weekday, day } = dayParts(d);
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityLabel={formatDay(d)}
              accessibilityState={{ selected }}
              onPress={() => setDate(d)}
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
      {open ? (
        open.length ? (
          open.map(({ courtId, slots }) => {
            const court = facility.courts.find((c) => c.id === courtId);
            return (
              <Card key={courtId} style={{ gap: 10 }}>
                <View>
                  <Text variant="strong">{court?.name ?? 'Court'}</Text>
                  <Text variant="small" color="textFaint">
                    {[court?.sport.name, court?.surface, court && (court.isIndoor ? 'Indoor' : 'Outdoor')].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {slots.map((s) => (
                    <Pressable
                      key={s.id}
                      disabled={!canBook}
                      accessibilityRole={canBook ? 'button' : undefined}
                      accessibilityLabel={`${canBook ? 'Book ' : ''}${formatTime(s.startTime)} to ${formatTime(s.endTime)}, ${formatPKR(s.price)}`}
                      onPress={() =>
                        router.push({
                          pathname: '/book',
                          params: {
                            slotId: s.id,
                            facilityName: facility.name,
                            courtName: court?.name ?? 'Court',
                            sportName: court?.sport.name ?? '',
                            date,
                            start: s.startTime,
                            end: s.endTime,
                            price: String(s.price),
                            autoConfirm: facility.rules.autoConfirm ? '1' : '0',
                            prepay: facility.rules.requireAdvancePayment ? '1' : '0',
                            freeHours: String(facility.rules.freeCancellationHours),
                          },
                        })
                      }
                      style={({ pressed }) => ({ borderRadius: radius.lg, backgroundColor: pressed ? colors.brand : colors.surfaceRaised, borderWidth: 1, borderColor: canBook ? colors.brand : colors.border, paddingHorizontal: 12, paddingVertical: 7 })}
                    >
                      <Text variant="smallStrong">{formatTime(s.startTime)}</Text>
                      <Text variant="small" color="textFaint">
                        {formatPKR(s.price)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </Card>
            );
          })
        ) : (
          <Card>
            <Text color="textMuted">Nothing free {formatDay(date).toLowerCase() === 'today' ? 'for the rest of today' : 'on this day'}. Try another day.</Text>
          </Card>
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <Skeleton height={110} />
      )}
    </View>
  );
}

/** Players who finished a booking here review it once (the server checks both). */
function VenueReview({ facility: f }: { facility: FacilityDetail }) {
  const toast = useToast();
  const review = useReviewVenue();
  const [writing, setWriting] = useState(false);
  if (!f.canReview) return null;
  if (writing)
    return (
      <ReviewForm
        title={`Review ${f.name}`}
        onSubmit={(rating, comment) => review.mutateAsync({ facilityId: f.id, rating, comment }).then(() => toast('Thanks, your review is posted.'))}
        onDone={() => setWriting(false)}
      />
    );
  if (f.canReview.allowed) return <Button label="Write a review" variant="secondary" onPress={() => setWriting(true)} testID="write-review" />;
  return f.canReview.reason ? (
    <Text variant="small" color="textFaint">
      {f.canReview.reason}
    </Text>
  ) : null;
}

const TIER_LABEL = { casual: 'Casual', regular: 'Regular', top: 'Top rivals' } as const;

/** The rivalry leaderboard for this venue (proposal 6.14). Nothing is shown when there are none. */
function VenueRivalries({ facilityId }: { facilityId: string }) {
  const { data } = useVenueRivalries(facilityId);
  if (!data?.length) return null;
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading">Rivalries here</Text>
      {data.slice(0, 5).map((b) => (
        <Card key={`${b.teamA.id}-${b.teamB.id}`} style={{ gap: 4 }}>
          <Text variant="strong">
            {b.rank}. {b.teamA.name} vs {b.teamB.name}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Badge label={TIER_LABEL[b.tier]} tone={b.tier === 'top' ? 'warning' : 'neutral'} />
            <Text variant="small" color="textMuted">
              {b.sport} · {b.record.winsA}–{b.record.winsB}
              {b.record.draws ? ` (${b.record.draws} drawn)` : ''} · {b.played} {b.played === 1 ? 'game' : 'games'}
            </Text>
          </View>
        </Card>
      ))}
    </View>
  );
}

export default function FacilityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const { data: f, error, refetch } = useFacility(id);

  if (!f) {
    return (
      <Screen>
        {error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}
      </Screen>
    );
  }
  const directions = f.latitude !== undefined && f.longitude !== undefined ? `https://www.google.com/maps/search/?api=1&query=${f.latitude},${f.longitude}` : null;
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: f.name }} />
      <Image source={sportImage(f.sports[0]?.name)} style={{ height: 190, borderRadius: radius['2xl'] }} contentFit="cover" />
      <View style={{ gap: 9 }}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <Text variant="title" style={{ flex: 1 }}>
            {f.name}
          </Text>
          <Rating rating={f.rating} count={f.reviewsCount} />
        </View>
        <Meta icon={MapPin}>{f.address}</Meta>
        <Meta icon={Clock}>{f.openingHours}</Meta>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 3 }}>
          {f.sports.map((s) => (
            <Badge key={s.id} label={s.name} tone="brand" />
          ))}
          {f.amenities?.map((a) => (
            <Badge key={a} label={a.replace(/_/g, ' ')} />
          ))}
        </View>
        {f.description && <Text color="textMuted">{f.description}</Text>}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {directions && <Button label="Directions" icon={MapPin} variant="secondary" size="md" onPress={() => void Linking.openURL(directions).catch(() => undefined)} />}
        {!!f.phone && <Button label="Call" icon={Phone} variant="secondary" size="md" onPress={() => void Linking.openURL(`tel:${f.phone.replace(/[^\d+]/g, '')}`).catch(() => undefined)} />}
      </View>
      {f.latitude !== undefined && f.longitude !== undefined && (
        <VenueMap
          label={`Map showing ${f.name}`}
          still
          center={{ lat: f.latitude, lng: f.longitude }}
          pins={[{ id: f.id, name: f.name, lat: f.latitude, lng: f.longitude }]}
          selectedId={f.id}
          fit
          style={{ height: 180, borderRadius: radius['2xl'] }}
        />
      )}
      {isPlayer(role) && <Text color="textMuted">Tap a free time to book it.</Text>}
      <Availability facility={f} canBook={isPlayer(role)} />
      <VenueDetails venue={f} />
      <VenueReview facility={f} />
      <VenueRivalries facilityId={f.id} />
      {f.reviews.length > 0 && (
        <View style={{ gap: 10 }}>
          <Text variant="heading">Reviews</Text>
          {f.reviews.slice(0, 5).map((r) => (
            <Card key={r.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text variant="strong">{r.playerName}</Text>
                <Text variant="smallStrong" color="brand" accessibilityLabel={`${r.rating} out of 5`}>
                  ★ {r.rating}
                </Text>
              </View>
              {!!r.comment && <Text color="textMuted">{r.comment}</Text>}
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
