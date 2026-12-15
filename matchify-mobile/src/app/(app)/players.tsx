import { router } from 'expo-router';
import { Contact, Star } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { usePlayerDirectory, type DirectoryPlayer } from '@/api/more';
import { SKILL_LEVELS } from '@/api/people';
import { useSports } from '@/api/queries';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { EmptyState } from '@/components/ui/States';
import { Badge, Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useDebounced } from '@/lib/useDebounced';

function PlayerCard({ p }: { p: DirectoryPlayer }) {
  return (
    <Card onPress={() => router.push(`/player/${p.id}`)} label={p.name} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {p.name}
        </Text>
        {p.isCaptain && <Badge label="Captain" tone="brand" />}
      </View>
      {p.sports.length > 0 && (
        <Text variant="small" color="textMuted">
          {p.sports.map((s) => `${s.sportName} (${s.level})`).join(' · ')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Star size={14} color="#d29b00" />
        <Text variant="small" color="textFaint">
          {p.rating !== null ? `${p.rating.toFixed(1)} from ${p.reviewsCount} ${p.reviewsCount === 1 ? 'review' : 'reviews'}` : 'No reviews yet'} · {p.matchesPlayed} matches played
        </Text>
      </View>
    </Card>
  );
}

/** Find players by name, sport and level (website: Players). */
export default function Players() {
  const [search, setSearch] = useState('');
  const [sportId, setSportId] = useState('all');
  const [level, setLevel] = useState('all');
  const debounced = useDebounced(search.trim(), 350);
  const sports = useSports();
  const query = usePlayerDirectory(debounced, sportId, level);
  return (
    <PagedList
      query={query}
      header={
        <View style={{ gap: 10 }}>
          <Input label="Search players" value={search} onChangeText={setSearch} placeholder="Name" autoCapitalize="words" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="All sports" selected={sportId === 'all'} onPress={() => setSportId('all')} />
            {sports.data?.map((s) => (
              <Chip key={s.id} label={s.name} selected={sportId === s.id} onPress={() => setSportId(s.id)} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="Any level" selected={level === 'all'} onPress={() => setLevel('all')} />
            {SKILL_LEVELS.map((l) => (
              <Chip key={l} label={l} selected={level === l} onPress={() => setLevel(l)} />
            ))}
          </View>
        </View>
      }
      empty={<EmptyState icon={Contact} title="No players found" message="Try another name, sport or level." />}
      renderItem={(p) => <PlayerCard p={p} />}
    />
  );
}
