import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { ExternalLink, MapPin, Phone } from 'lucide-react-native';
import { Linking, View } from 'react-native';
import { useDiscoveredPlace, verificationLabels } from '@/api/more';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';

const yesNo = (v: boolean | null, yes: string, no: string) => (v === null ? 'Not known' : v ? yes : no);

/** One discovered place: what the map data says about it, with its sources (website: Explore detail). */
export default function ExplorePlace() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: p, error, refetch } = useDiscoveredPlace(id);
  if (!p) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const maps = `https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`;
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: p.name }} />
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Badge label="Discovered place" />
          <Badge label={verificationLabels[p.verification]} tone={p.verification === 'verified' ? 'success' : 'warning'} />
        </View>
        <Text variant="title">{p.name}</Text>
        <Text variant="small" color="textMuted">
          {[p.address ?? p.area, p.city].filter(Boolean).join(', ')} · {p.facilityType}
        </Text>
      </View>
      {p.registeredVenue ? (
        <Notice tone="success" action={<Button label="Open venue" size="md" onPress={() => router.push(`/facility/${p.registeredVenue!.id}`)} />}>
          This place is on Matchify as {p.registeredVenue.name}, and you can book it there.
        </Notice>
      ) : (
        <Notice tone="info">Not a Matchify venue: booking isn’t available here. It may not be open to the public.</Notice>
      )}
      <Group title="About">
        <Row label="Sports" detail={p.sports.join(', ') || 'Not known'} />
        <Row label="Indoor or outdoor" detail={yesNo(p.indoor, 'Indoor', 'Outdoor')} />
        {!!p.surface && <Row label="Surface" detail={p.surface} />}
        {p.amenities.length > 0 && <Row label="Amenities" detail={p.amenities.join(', ')} />}
        {!!p.access && <Row label="Access" detail={p.access} />}
        <Row icon={MapPin} label="Open in the map" detail="OpenStreetMap" onPress={() => void WebBrowser.openBrowserAsync(maps).catch(() => undefined)} last={!p.phone && !p.website} />
        {!!p.phone && <Row icon={Phone} label={p.phone} detail="Call" onPress={() => void Linking.openURL(`tel:${p.phone!.replace(/\s/g, '')}`)} last={!p.website} />}
        {!!p.website && <Row icon={ExternalLink} label="Website" detail={p.website} onPress={() => void WebBrowser.openBrowserAsync(p.website!).catch(() => undefined)} last />}
      </Group>
      {p.courts.length > 0 && (
        <Group title={`Courts and pitches (${p.courts.length})`}>
          {p.courts.map((c, i) => (
            <Row
              key={i}
              label={c.name ?? `Court ${i + 1}`}
              detail={[c.sports.join(', '), c.surface, c.floodlit === null ? null : c.floodlit ? 'Floodlit' : 'No floodlights'].filter(Boolean).join(' · ') || undefined}
              last={i === p.courts.length - 1}
            />
          ))}
        </Group>
      )}
      {p.verificationNotes.length > 0 && (
        <Card style={{ gap: 4 }}>
          <Text variant="smallStrong">How it was checked</Text>
          {p.verificationNotes.map((n, i) => (
            <Text key={i} variant="small" color="textMuted">
              • {n}
            </Text>
          ))}
        </Card>
      )}
      <Group title="Sources">
        {p.sources.map((s, i) => (
          <Row key={s.id} label={s.source} detail={`${s.licence} · retrieved ${s.retrievedOn}`} onPress={() => void WebBrowser.openBrowserAsync(s.url).catch(() => undefined)} last={i === p.sources.length - 1} />
        ))}
      </Group>
      <Text variant="small" color="textFaint" center>
        {p.attribution}
      </Text>
    </Screen>
  );
}
