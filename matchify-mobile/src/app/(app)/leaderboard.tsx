import { Trophy } from 'lucide-react-native';
import { View } from 'react-native';
import { useLeaderboard } from '@/api/community';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Group } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

/** Teams across every tournament and league: titles first, then wins and goal difference. */
export default function Leaderboard() {
  const { colors } = useTheme();
  const { data, error, refetch } = useLeaderboard();
  return (
    <Screen onRefresh={refetch}>
      {data ? (
        data.length ? (
          <Group>
            {data.map((r, i) => (
              <View key={r.teamId} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: i === data.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
                <Text variant="heading" style={{ width: 30 }}>
                  {r.rank}
                </Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="strong">{r.teamName}</Text>
                  <Text variant="small" color="textFaint">
                    {r.sportName} · {r.tournaments} {r.tournaments === 1 ? 'tournament' : 'tournaments'} · W{r.won} D{r.drawn} L{r.lost} · GD {r.goalDifference > 0 ? '+' : ''}
                    {r.goalDifference}
                  </Text>
                </View>
                {r.titles > 0 && <Badge label={`${r.titles} ${r.titles === 1 ? 'title' : 'titles'}`} tone="warning" />}
              </View>
            ))}
          </Group>
        ) : (
          <EmptyState icon={Trophy} title="No results yet" message="Teams appear here once tournament games have been played." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
