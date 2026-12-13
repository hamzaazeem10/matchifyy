import { useState } from 'react';
import { View } from 'react-native';
import { useTeamSuggestion } from '@/api/ai';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';

/** The organizer: the most even split of the players who are in (14.7). Saving named teams is on the website. */
export function BalancedTeams({ matchId }: { matchId: string }) {
  const [asked, setAsked] = useState(false);
  const { data, error, isFetching, refetch } = useTeamSuggestion(matchId, asked);
  if (!asked) return <Button label="Suggest balanced teams" variant="secondary" size="md" onPress={() => setAsked(true)} testID="balance-teams" />;
  if (error) return <Notice tone="info">{messageOf(error)}</Notice>;
  if (!data) return <Button label="Suggest balanced teams" variant="secondary" size="md" loading onPress={() => undefined} />;
  return (
    <View style={{ gap: 10 }} testID="balanced-teams">
      <Text variant="heading">Balanced teams · {data.verdict}</Text>
      {data.teams.map((t, i) => (
        <Group key={i} title={`Team ${i === 0 ? 'A' : 'B'} · strength ${t.strength}`}>
          {t.players.map((p, j) => (
            <Row key={p.userId} label={p.name} detail={p.unknown ? 'New: no history yet' : p.skillLevel ?? undefined} last={j === t.players.length - 1} />
          ))}
        </Group>
      ))}
      {data.explanation.length > 0 && (
        <Text variant="small" color="textMuted">
          {data.explanation.join(' ')}
        </Text>
      )}
      <Button label="Update with current players" variant="ghost" size="md" loading={isFetching} onPress={() => void refetch()} />
    </View>
  );
}
