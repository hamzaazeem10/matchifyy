import { router } from 'expo-router';
import { Plus, Shield, Trophy, Users } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useMatches } from '@/api/queries';
import { MatchCard } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle } from '@/components/ui/Screen';
import { EmptyState } from '@/components/ui/States';
import { Chip } from '@/components/ui/Surface';

export default function Matches() {
  const [scope, setScope] = useState<'find' | 'mine'>('find');
  const query = useMatches(scope);
  return (
    <PagedList
      query={query}
      renderItem={(m) => <MatchCard match={m} />}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle title="Matches" subtitle="Join a game that needs players" />
          <Button label="Organize a match" icon={Plus} size="md" onPress={() => router.push('/match/new')} testID="new-match" />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="Teams" icon={Shield} variant="secondary" size="md" onPress={() => router.push('/teams')} testID="open-teams" />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Tournaments" icon={Trophy} variant="secondary" size="md" onPress={() => router.push('/tournaments')} testID="open-tournaments" />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Chip label="Find a match" selected={scope === 'find'} onPress={() => setScope('find')} />
            <Chip label="My matches" selected={scope === 'mine'} onPress={() => setScope('mine')} />
          </View>
        </View>
      }
      empty={
        scope === 'find' ? (
          <EmptyState icon={Users} title="No open matches" message="When someone needs players, their match shows up here." />
        ) : (
          <EmptyState icon={Users} title="No matches yet" message="Matches you join or organize show up here." action={{ label: 'Find a match', onPress: () => setScope('find') }} />
        )
      }
    />
  );
}
