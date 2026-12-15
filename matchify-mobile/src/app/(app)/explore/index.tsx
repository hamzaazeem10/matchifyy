import { router } from 'expo-router';
import { MapPinned } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useDiscovered, verificationLabels, type DiscoveredCity, type DiscoveredSummary } from '@/api/more';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useDebounced } from '@/lib/useDebounced';

const CITIES: (DiscoveredCity | 'all')[] = ['all', 'Islamabad', 'Rawalpindi'];

function PlaceCard({ p }: { p: DiscoveredSummary }) {
  return (
    <Card onPress={() => router.push(`/explore/${p.id}`)} label={p.name} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Badge label="Discovered place" tone="neutral" />
        <Badge label={verificationLabels[p.verification]} tone={p.verification === 'verified' ? 'success' : p.verification === 'unverified' ? 'warning' : 'info'} />
      </View>
      <Text variant="strong">{p.name}</Text>
      <Text variant="small" color="textMuted">
        {[p.area, p.city].filter(Boolean).join(', ')} · {p.facilityType}
      </Text>
      {p.sports.length > 0 && (
        <Text variant="small" color="textFaint">
          {p.sports.slice(0, 4).join(' · ')}
          {p.sports.length > 4 ? ` +${p.sports.length - 4} more` : ''}
          {p.courtsCount ? ` · ${p.courtsCount} courts or pitches mapped` : ''}
        </Text>
      )}
      <Text variant="small" color={p.registeredVenue ? 'brand' : 'textFaint'}>
        {p.registeredVenue ? `Bookable on Matchify as ${p.registeredVenue.name}` : 'Booking not available on Matchify'}
      </Text>
    </Card>
  );
}

/** Sports places from public map data, apart from Matchify's bookable venues (website: Explore). */
export default function Explore() {
  const [city, setCity] = useState<DiscoveredCity | 'all'>('all');
  const [sport, setSport] = useState('all');
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 350);
  const query = useDiscovered({ city, sport, search: debounced });
  const first = query.data?.pages[0];
  return (
    <PagedList
      query={query}
      header={
        <View style={{ gap: 10 }}>
          <Notice tone="info">These are places found on public map data, not Matchify venues. They may not be open to the public, and you can’t book them here. To book a court, use Discover.</Notice>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CITIES.map((c) => (
              <Chip key={c} label={c === 'all' ? 'Both cities' : `${c}${first ? ` ${first.facets.cities[c] ?? 0}` : ''}`} selected={city === c} onPress={() => setCity(c)} />
            ))}
          </View>
          <Input label="Search name or area" value={search} onChangeText={setSearch} placeholder="e.g. G-9, cricket, Jinnah" />
          {first && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Chip label="All sports" selected={sport === 'all'} onPress={() => setSport('all')} />
              {first.facets.sports.slice(0, 12).map((s) => (
                <Chip key={s.name} label={`${s.name} (${s.count})`} selected={sport === s.name} onPress={() => setSport(s.name)} />
              ))}
            </View>
          )}
          {first && (
            <Text variant="small" color="textFaint">
              {first.total} places found · {first.attribution}
            </Text>
          )}
        </View>
      }
      empty={<EmptyState icon={MapPinned} title="No places found" message="Try another area, sport or city." />}
      renderItem={(p) => <PlaceCard p={p} />}
    />
  );
}
