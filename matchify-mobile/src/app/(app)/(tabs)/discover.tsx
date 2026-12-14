import { router } from 'expo-router';
import { Map as MapIcon, SearchX } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useFacilities, useNearby, useSports } from '@/api/queries';
import type { Facility } from '@/api/types';
import { FacilityCard, Rating } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle } from '@/components/ui/Screen';
import { EmptyState } from '@/components/ui/States';
import { Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatKm } from '@/lib/format';
import { useMyLocation } from '@/lib/location';
import { useDebounced } from '@/lib/useDebounced';

const RADII = [5, 10] as const;
type Radius = (typeof RADII)[number] | null;

/** A small card for the "Near you" row. */
function NearCard({ facility: f }: { facility: Facility }) {
  return (
    <Card onPress={() => router.push(`/facility/${f.id}`)} label={`${f.name}, ${f.distanceKm !== undefined ? `${formatKm(f.distanceKm)} away` : f.area}`} style={{ width: 200, gap: 4 }}>
      <Text variant="strong" numberOfLines={1}>
        {f.name}
      </Text>
      <Text variant="small" color="textMuted" numberOfLines={1}>
        {f.distanceKm !== undefined ? `${formatKm(f.distanceKm)} · ` : ''}
        {f.area}
      </Text>
      <Rating rating={f.rating} count={f.reviewsCount} />
    </Card>
  );
}

export default function Discover() {
  const [search, setSearch] = useState('');
  const [sport, setSport] = useState('all');
  const [radius, setRadius] = useState<Radius>(null);
  const sports = useSports();
  const location = useMyLocation();
  const near = radius && location.coords ? { ...location.coords, radiusKm: radius } : null;
  const query = useFacilities(useDebounced(search.trim()), sport, near);
  const nearby = useNearby(location.coords);
  const filtered = !!search.trim() || sport !== 'all' || !!radius;
  // Location is asked for only when someone picks a distance; without it the filter stays off.
  const pickRadius = async (r: Radius) => {
    if (r && !location.coords && !(await location.request())) return setRadius(null);
    setRadius(r);
  };
  return (
    <PagedList
      query={query}
      renderItem={(f) => <FacilityCard facility={f} />}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle
            title="Discover"
            subtitle="Courts in Islamabad and Rawalpindi"
            right={
              <Button
                label="Map"
                icon={MapIcon}
                variant="secondary"
                size="md"
                onPress={() =>
                  router.push({
                    pathname: '/map',
                    params: { search: search.trim(), sport, ...(location.coords ? { lat: String(location.coords.lat), lng: String(location.coords.lng) } : {}), ...(near ? { radius: String(near.radiusKm) } : {}) },
                  })
                }
                testID="open-map"
              />
            }
          />
          <Input label="Search" value={search} onChangeText={setSearch} placeholder="Venue, area or sport" autoCorrect={false} returnKeyType="search" maxLength={100} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            <Chip label="All sports" selected={sport === 'all'} onPress={() => setSport('all')} />
            {sports.data?.map((s) => (
              <Chip key={s.id} label={s.name} selected={sport === s.id} onPress={() => setSport(s.id)} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            <Chip label="Anywhere" selected={radius === null} onPress={() => void pickRadius(null)} />
            {RADII.map((r) => (
              <Chip key={r} label={`Within ${r} km`} selected={radius === r} onPress={() => void pickRadius(r)} />
            ))}
          </ScrollView>
          {location.state.status === 'asking' && (
            <Text variant="small" color="textMuted">
              Finding where you are…
            </Text>
          )}
          {(location.state.status === 'denied' || location.state.status === 'unavailable') && (
            <Notice tone="info">
              {location.state.status === 'denied'
                ? 'Matchify needs your location to search near you. Allow it in your phone’s settings, or search by area instead.'
                : 'Your location isn’t available right now. Turn on location, or search by area instead.'}
            </Notice>
          )}
          {!!nearby.data?.data.length && (
            <View style={{ gap: 8 }} testID="near-you">
              <Text variant="overline" color="textFaint">
                Near you
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
                {nearby.data.data.map((f) => (
                  <NearCard key={f.id} facility={f} />
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      }
      empty={
        <EmptyState
          icon={SearchX}
          title="No venues found"
          message={radius ? `Nothing bookable within ${radius} km. Try a wider area.` : filtered ? 'Try another sport or a shorter search.' : 'Venues show up here as soon as they join Matchify.'}
          action={
            filtered
              ? {
                  label: 'Clear filters',
                  onPress: () => {
                    setSearch('');
                    setSport('all');
                    setRadius(null);
                  },
                }
              : undefined
          }
        />
      }
    />
  );
}
