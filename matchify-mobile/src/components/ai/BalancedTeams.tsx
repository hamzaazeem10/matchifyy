import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { useEvaluateTeams, useSavedTeams, useSaveTeams, useTeamSuggestion, type BalancedPlayer } from '@/api/ai';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useTheme } from '@/theme/ThemeProvider';

const ids = (players: BalancedPlayer[]) => players.map((p) => p.userId);

/** The teams the organizer saved, for everyone in the match. */
export function SavedTeams({ matchId }: { matchId: string }) {
  const { data } = useSavedTeams(matchId, true);
  if (!data?.teams) return null;
  return (
    <View style={{ gap: 10 }} testID="saved-teams">
      {data.teams.map((t) => (
        <Group key={t.name} title={t.name}>
          {t.players.map((p, i) => (
            <Row key={p.userId} label={p.name} last={i === t.players.length - 1} />
          ))}
        </Group>
      ))}
      {data.unassigned.length > 0 && (
        <Text variant="small" color="textMuted">
          Not on a team yet: {data.unassigned.map((p) => p.name).join(', ')}.
        </Text>
      )}
    </View>
  );
}

/**
 * The organizer: the most even split of the players who are in (14.7). Tap one player on each side to swap them, then
 * save; every player is told their team. Nothing is saved before that.
 */
export function BalancedTeams({ matchId }: { matchId: string }) {
  const { colors } = useTheme();
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  const [picked, setPicked] = useState<[string | null, string | null]>([null, null]);
  const { data, error, isFetching, refetch } = useTeamSuggestion(matchId, asked);
  const evaluate = useEvaluateTeams();
  const save = useSaveTeams();
  if (!asked) return <Button label="Suggest balanced teams" variant="secondary" size="md" onPress={() => setAsked(true)} testID="balance-teams" />;
  if (error && !data) return <Notice tone="info">{messageOf(error)}</Notice>;
  if (!data) return <Button label="Suggest balanced teams" variant="secondary" size="md" loading onPress={() => undefined} />;

  const [a, b] = data.teams;
  const pick = (side: 0 | 1, userId: string) =>
    setPicked((now) => {
      const next: typeof now = [...now];
      next[side] = now[side] === userId ? null : userId;
      return next;
    });
  const swap = () => {
    const [x, y] = picked;
    if (!x || !y) return;
    evaluate.mutate(
      { matchId, teamA: ids(a.players).map((u) => (u === x ? y : u)), teamB: ids(b.players).map((u) => (u === y ? x : u)) },
      { onSuccess: () => setPicked([null, null]), onError: (e) => toast(messageOf(e), 'error') },
    );
  };
  const confirmSave = () =>
    Alert.alert('Save these teams?', 'Each player is told which team they’re on. Saving again later replaces these teams.', [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Save teams', onPress: () => save.mutate({ matchId, teamA: ids(a.players), teamB: ids(b.players) }, { onSuccess: () => toast('Teams saved. Players have been told.'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);

  return (
    <View style={{ gap: 10 }} testID="balanced-teams">
      <Text variant="heading">Balanced teams · {data.verdict}</Text>
      {data.teams.map((t, i) => (
        <Group key={i} title={`Team ${i === 0 ? 'A' : 'B'} · strength ${t.strength}`}>
          {t.players.map((p, j) => {
            const selected = picked[i as 0 | 1] === p.userId;
            return (
              <Pressable
                key={p.userId}
                accessibilityRole="button"
                accessibilityLabel={`${p.name}, team ${i === 0 ? 'A' : 'B'}`}
                accessibilityState={{ selected }}
                onPress={() => pick(i as 0 | 1, p.userId)}
                style={{ paddingHorizontal: 16, paddingVertical: 11, minHeight: 56, justifyContent: 'center', borderBottomWidth: j === t.players.length - 1 ? 0 : 1, borderBottomColor: colors.border, backgroundColor: selected ? colors.brandSoft : 'transparent' }}
              >
                <Text variant="strong" color={selected ? 'brand' : 'text'}>
                  {p.name}
                </Text>
                <Text variant="small" color="textFaint">
                  {p.unknown ? 'New: no history yet' : p.skillLevel}
                </Text>
              </Pressable>
            );
          })}
        </Group>
      ))}
      {data.explanation.length > 0 && (
        <Text variant="small" color="textMuted">
          {data.explanation.join(' ')}
        </Text>
      )}
      {picked[0] && picked[1] ? (
        <Button label="Swap these two players" variant="secondary" size="md" loading={evaluate.isPending} onPress={swap} testID="swap-players" />
      ) : (
        <Text variant="small" color="textFaint">
          To change the teams, tap one player on each side and swap them.
        </Text>
      )}
      <Button label="Save teams" size="md" loading={save.isPending} disabled={evaluate.isPending || isFetching} onPress={confirmSave} testID="save-teams" />
      <Button
        label="Suggest again"
        variant="ghost"
        size="md"
        loading={isFetching}
        onPress={() => {
          setPicked([null, null]);
          void refetch();
        }}
      />
    </View>
  );
}
