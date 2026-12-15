import { router } from 'expo-router';
import { CalendarDays } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useUpcomingEvents, type UpcomingEvent } from '@/api/more';
import { useSports } from '@/api/queries';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatTimeRange } from '@/lib/format';

const KINDS = [
  { key: 'all', label: 'Everything' },
  { key: 'tournament', label: 'Tournaments' },
  { key: 'match', label: 'Matches' },
] as const;
const RANGES = [7, 14, 30] as const;

/** The website's path to the app's screen. */
const pathFor = (e: UpcomingEvent) => (e.kind === 'tournament' ? `/tournament/${e.id.replace(/^tournament-/, '')}` : `/match/${e.id.replace(/^match-/, '')}`);

function EventCard({ e }: { e: UpcomingEvent }) {
  const when = e.kind === 'tournament' ? (e.endDate && e.endDate !== e.date ? `${formatDay(e.date)} to ${formatDay(e.endDate)}` : formatDay(e.date)) : `${formatDay(e.date)} · ${formatTimeRange(e.startTime ?? '', e.endTime ?? '')}`;
  const state = e.state === 'in_progress' ? { label: 'Under way', tone: 'info' as const } : e.state === 'open' ? { label: 'Open', tone: 'success' as const } : { label: 'Full', tone: 'neutral' as const };
  return (
    <Card onPress={() => router.push(pathFor(e) as never)} label={e.title} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Badge label={e.kind === 'tournament' ? 'Tournament' : 'Match'} tone="brand" />
        <Badge label={state.label} tone={state.tone} />
        {e.mine && <Badge label="You’re in" tone="warning" />}
      </View>
      <Text variant="strong">{e.title}</Text>
      <Text variant="small" color="textMuted">
        {e.sportName} · {e.facilityName}, {e.area}
      </Text>
      <Text variant="small" color="textFaint">
        {when} · {e.filled}/{e.capacity} {e.kind === 'tournament' ? 'teams' : 'players'}
      </Text>
    </Card>
  );
}

/** Tournaments and matches coming up (website: Events). */
export default function Events() {
  const [kind, setKind] = useState<(typeof KINDS)[number]['key']>('all');
  const [sportId, setSportId] = useState('all');
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);
  const sports = useSports();
  const { data, error, refetch } = useUpcomingEvents(kind, sportId, days);
  return (
    <Screen onRefresh={refetch}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {KINDS.map((k) => (
          <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label="All sports" selected={sportId === 'all'} onPress={() => setSportId('all')} />
        {sports.data?.map((s) => (
          <Chip key={s.id} label={s.name} selected={sportId === s.id} onPress={() => setSportId(s.id)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {RANGES.map((d) => (
          <Chip key={d} label={`Next ${d} days`} selected={days === d} onPress={() => setDays(d)} />
        ))}
      </View>
      {data ? (
        data.length ? (
          data.map((e) => <EventCard key={e.id} e={e} />)
        ) : (
          <EmptyState icon={CalendarDays} title="Nothing coming up" message="No tournaments or matches with room in these days. Try a longer range or another sport." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
