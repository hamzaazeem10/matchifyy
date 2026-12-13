import { router } from 'expo-router';
import { CalendarDays, MapPin, Plus, Trophy } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { statusLabels, statusTones, useTournaments, type TournamentStatus, type TournamentSummary } from '@/api/community';
import { useUser } from '@/auth/session';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay } from '@/lib/format';
import { ownsVenues } from '@/lib/roles';

const FILTERS: { key: TournamentStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'registration', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'completed', label: 'Finished' },
];

function TournamentCard({ t }: { t: TournamentSummary }) {
  return (
    <Card onPress={() => router.push(`/tournament/${t.id}`)} label={`${t.name}, ${statusLabels[t.status]}`} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {t.name}
        </Text>
        <Badge label={statusLabels[t.status]} tone={statusTones[t.status]} />
      </View>
      <Meta icon={MapPin}>
        {t.facilityName}, {t.area}
      </Meta>
      <Meta icon={CalendarDays}>
        {formatDay(t.startDate)} to {formatDay(t.endDate)}
      </Meta>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge label={t.sportName} tone="brand" />
        <Badge label={t.format === 'league' ? 'League' : 'Knockout'} />
        <Badge label={`${t.teamsCount}/${t.maxTeams} teams`} />
        {t.relation === 'registered' && <Badge label="Your team is in" tone="success" />}
        {t.championName && <Badge label={`Champion: ${t.championName}`} tone="warning" />}
      </View>
    </Card>
  );
}

/** Players and captains: every public tournament. Owners: only the ones they host (the API decides). */
export default function Tournaments() {
  const { role } = useUser();
  const host = ownsVenues(role);
  const [status, setStatus] = useState<TournamentStatus | 'all'>('all');
  const query = useTournaments(status);
  return (
    <PagedList
      query={query}
      renderItem={(t) => <TournamentCard t={t} />}
      header={
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {host && (
              <View style={{ flex: 1 }}>
                <Button label="Host a tournament" icon={Plus} size="md" onPress={() => router.push('/tournament/new')} testID="new-tournament" />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Button label="Leaderboard" icon={Trophy} variant="secondary" size="md" onPress={() => router.push('/leaderboard')} />
            </View>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            {FILTERS.map((f) => (
              <Chip key={f.key} label={f.label} selected={status === f.key} onPress={() => setStatus(f.key)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={
        <EmptyState
          icon={Trophy}
          title={host ? 'You haven’t hosted a tournament' : 'No tournaments here'}
          message={host ? 'Host a knockout or a league at one of your approved venues.' : 'Tournaments at Matchify venues show up here.'}
        />
      }
    />
  );
}
