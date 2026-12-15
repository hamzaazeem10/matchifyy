import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { View } from 'react-native';
import { useActiveAdverts, useUpcomingEvents } from '@/api/more';
import { Button } from '@/components/ui/Button';
import { Badge, Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatTime } from '@/lib/format';

/** Approved adverts from venues, always marked as adverts (website: AdvertStrip on the dashboard). */
export function AdvertStrip() {
  const { data } = useActiveAdverts();
  if (!data?.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {data.slice(0, 3).map((a) => (
        <Card
          key={a.id}
          label={a.title}
          onPress={a.facilityId ? () => router.push(`/facility/${a.facilityId}`) : a.linkUrl ? () => void WebBrowser.openBrowserAsync(a.linkUrl!).catch(() => undefined) : undefined}
          style={{ gap: 4 }}
        >
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Badge label="Advert" tone="warning" />
            {!!a.facilityName && <Badge label={a.facilityName} tone="brand" />}
          </View>
          <Text variant="strong">{a.title}</Text>
          <Text variant="small" color="textMuted">
            {a.body}
          </Text>
        </Card>
      ))}
    </View>
  );
}

/** The next few tournaments and matches with room (website: UpcomingEventsCard). */
export function UpcomingEvents() {
  const { data } = useUpcomingEvents('all', 'all', 21);
  if (!data?.length) return null;
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading">Coming up</Text>
      {data.slice(0, 3).map((e) => (
        <Card
          key={e.id}
          label={e.title}
          onPress={() => router.push((e.kind === 'tournament' ? `/tournament/${e.id.replace(/^tournament-/, '')}` : `/match/${e.id.replace(/^match-/, '')}`) as never)}
          style={{ gap: 4 }}
        >
          <Badge label={e.kind === 'tournament' ? 'Tournament' : 'Match'} tone="brand" />
          <Text variant="strong">{e.title}</Text>
          <Text variant="small" color="textMuted">
            {e.sportName} · {e.facilityName} · {formatDay(e.date)}
            {e.startTime ? ` at ${formatTime(e.startTime)}` : ''} · {e.filled}/{e.capacity} {e.kind === 'tournament' ? 'teams' : 'players'}
          </Text>
        </Card>
      ))}
      <Button label="See all events" variant="ghost" size="md" onPress={() => router.push('/events')} />
    </View>
  );
}
