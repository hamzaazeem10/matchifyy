import { Sparkles } from 'lucide-react-native';
import { View } from 'react-native';
import { useRecommendations, useSlotSuggestions } from '@/api/ai';
import { SuggestionCard } from '@/components/ai/SuggestionCard';
import { FacilityCard } from '@/components/cards/cards';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';

/** Players: venues picked for them and free times that fit how they usually play (14.1, 14.2). */
export default function ForYou() {
  const recs = useRecommendations();
  const slots = useSlotSuggestions();
  const refresh = async () => {
    await Promise.all([recs.refetch(), slots.refetch()]);
  };
  return (
    <Screen onRefresh={refresh}>
      <View style={{ gap: 10 }}>
        <Text variant="heading">Times for you</Text>
        <Text variant="small" color="textMuted">
          {slots.data?.hasRoutine ? 'Free times close to when and where you usually play.' : 'Popular free times. Book a few games and these start following your routine.'}
        </Text>
        {slots.data ? (
          slots.data.suggestions.length ? (
            slots.data.suggestions.map((s) => <SuggestionCard key={s.slotId} s={s} />)
          ) : (
            <Card>
              <EmptyState icon={Sparkles} title="No suggestions right now" message="There are no free times that fit yet. Check Discover for every venue." />
            </Card>
          )
        ) : slots.error ? (
          <ErrorState error={slots.error} onRetry={() => void slots.refetch()} />
        ) : (
          <LoadingCards count={2} height={100} />
        )}
      </View>
      <View style={{ gap: 10 }}>
        <Text variant="heading">Venues for you</Text>
        {recs.data ? (
          recs.data.length ? (
            recs.data.map((r) => (
              <View key={r.facility.id} style={{ gap: 6 }}>
                <FacilityCard facility={r.facility} />
                {r.reasons.length > 0 && (
                  <Text variant="small" color="textMuted">
                    Why: {r.reasons.join(' · ')}
                  </Text>
                )}
              </View>
            ))
          ) : (
            <Card>
              <EmptyState icon={Sparkles} title="No picks yet" message="Book or rate a venue and we’ll suggest similar ones." />
            </Card>
          )
        ) : recs.error ? (
          <ErrorState error={recs.error} onRetry={() => void recs.refetch()} />
        ) : (
          <LoadingCards count={2} />
        )}
      </View>
    </Screen>
  );
}
