import { SearchX } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useFacilities, useSports } from '@/api/queries';
import { FacilityCard } from '@/components/cards/cards';
import { Input } from '@/components/ui/Input';
import { PagedList } from '@/components/ui/PagedList';
import { PageTitle } from '@/components/ui/Screen';
import { EmptyState } from '@/components/ui/States';
import { Chip } from '@/components/ui/Surface';
import { useDebounced } from '@/lib/useDebounced';

export default function Discover() {
  const [search, setSearch] = useState('');
  const [sport, setSport] = useState('all');
  const sports = useSports();
  const query = useFacilities(useDebounced(search.trim()), sport);
  const filtered = !!search.trim() || sport !== 'all';
  return (
    <PagedList
      query={query}
      renderItem={(f) => <FacilityCard facility={f} />}
      header={
        <View style={{ gap: 14 }}>
          <PageTitle title="Discover" subtitle="Courts in Islamabad and Rawalpindi" />
          <Input label="Search" value={search} onChangeText={setSearch} placeholder="Venue, area or sport" autoCorrect={false} returnKeyType="search" maxLength={100} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
            <Chip label="All sports" selected={sport === 'all'} onPress={() => setSport('all')} />
            {sports.data?.map((s) => (
              <Chip key={s.id} label={s.name} selected={sport === s.id} onPress={() => setSport(s.id)} />
            ))}
          </ScrollView>
        </View>
      }
      empty={
        <EmptyState
          icon={SearchX}
          title="No venues found"
          message={filtered ? 'Try another sport or a shorter search.' : 'Venues show up here as soon as they join Matchify.'}
          action={
            filtered
              ? {
                  label: 'Clear filters',
                  onPress: () => {
                    setSearch('');
                    setSport('all');
                  },
                }
              : undefined
          }
        />
      }
    />
  );
}
