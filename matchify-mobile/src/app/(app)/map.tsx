import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { messageOf } from '@/api/http';
import { useMapPins, useSports } from '@/api/queries';
import { Rating } from '@/components/cards/cards';
import { VenueMap } from '@/components/map/VenueMap';
import type { GeoBounds } from '@/components/map/page';
import { Button } from '@/components/ui/Button';
import { Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatKm, formatPKR, formatTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';

/** Venues on a map, with Discover's filters. Move the map and search there; tap a pin to see the venue (6.3). */
export default function MapScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{ search?: string; sport?: string; lat?: string; lng?: string; radius?: string }>();
  const [sport, setSport] = useState(p.sport || 'all');
  const [selected, setSelected] = useState<string | null>(null);
  // Where the map was moved to, and the area last searched. Searching an area replaces "within x km".
  const [moved, setMoved] = useState<GeoBounds | null>(null);
  const [area, setArea] = useState<GeoBounds | null>(null);
  const sports = useSports();
  const origin = p.lat && p.lng ? { lat: Number(p.lat), lng: Number(p.lng) } : null;
  const radiusKm = origin && p.radius ? Number(p.radius) : null;
  const { data, error, isFetching, refetch } = useMapPins({ search: p.search ?? '', sport, origin, radiusKm, area });
  const pins = data?.pins ?? [];
  const venue = pins.find((v) => v.id === selected);
  const note = error ? messageOf(error) : data && !pins.length ? (area ? 'No venues in this area.' : 'No venues match.') : null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.ink }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 18, paddingVertical: 10 }}>
        <Chip label="All sports" selected={sport === 'all'} onPress={() => setSport('all')} />
        {sports.data?.map((s) => (
          <Chip key={s.id} label={s.name} selected={sport === s.id} onPress={() => setSport(s.id)} />
        ))}
      </ScrollView>
      <View style={{ flex: 1 }}>
        <VenueMap
          label={`Map with ${pins.length} ${pins.length === 1 ? 'venue' : 'venues'}`}
          style={{ flex: 1 }}
          pins={pins}
          selectedId={selected}
          origin={origin}
          radiusKm={area ? null : radiusKm}
          fit={!area}
          onPin={setSelected}
          onMap={() => setSelected(null)}
          onArea={setMoved}
        />
        <View pointerEvents="box-none" style={{ position: 'absolute', top: 12, left: 62, right: 62, alignItems: 'center', gap: 8 }}>
          {moved && moved !== area && (
            <Button
              label="Search this area"
              size="md"
              onPress={() => {
                setSelected(null);
                setArea(moved);
              }}
              testID="search-area"
            />
          )}
          {isFetching && <ActivityIndicator color={colors.brand} accessibilityLabel="Looking for venues" />}
        </View>
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 14, right: 14, bottom: insets.bottom + 26, gap: 8 }}>
          {note && (
            <Notice tone={error ? 'danger' : 'info'} action={error ? <Button label="Try again" variant="secondary" size="md" onPress={() => void refetch()} /> : undefined}>
              {note}
            </Notice>
          )}
          {venue && (
            <Card onPress={() => router.push(`/facility/${venue.id}`)} label={`${venue.name}, see courts and times`} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Text variant="strong" style={{ flex: 1 }}>
                  {venue.name}
                </Text>
                <Rating rating={venue.rating} count={venue.reviewsCount} />
              </View>
              <Text variant="small" color="textMuted">
                {venue.area}
                {venue.distanceKm !== undefined ? ` · ${formatKm(venue.distanceKm)} away` : ''} · {venue.sports.join(', ')}
              </Text>
              <Text variant="small" color="textMuted">
                From {formatPKR(venue.startingPricePerHour)} an hour
                {venue.nextSlot ? ` · next free ${formatDay(venue.nextSlot.date)}, ${formatTime(venue.nextSlot.startTime)}` : ''}
              </Text>
              <Text variant="smallStrong" color="brand">
                See courts and times
              </Text>
            </Card>
          )}
        </View>
      </View>
    </View>
  );
}
