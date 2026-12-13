import { Stack, useLocalSearchParams } from 'expo-router';
import { CalendarDays, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import {
  statusLabels,
  statusTones,
  useCancelTournament,
  useDraw,
  useMoveGame,
  useRegisterTeam,
  useScore,
  useTournament,
  useWithdrawTeam,
  type Fixture,
  type TournamentDetail,
} from '@/api/community';
import { messageOf } from '@/api/http';
import { Meta } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Group, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { scoreProblem } from '@/lib/communityValidation';
import { formatDay, formatTime } from '@/lib/format';
import { normaliseTime } from '@/lib/venueValidation';
import { useTheme } from '@/theme/ThemeProvider';

/** Captains: register one of their teams of the right sport, or withdraw one before the draw. */
function Registration({ t }: { t: TournamentDetail }) {
  const toast = useToast();
  const register = useRegisterTeam();
  const withdraw = useWithdrawTeam();
  const [teamId, setTeamId] = useState(t.registration.eligibleTeams[0]?.id ?? '');
  const { allowed, reason, eligibleTeams, myRegisteredTeams } = t.registration;
  if (t.isOrganizer || (!allowed && !reason && !myRegisteredTeams.length)) return null;
  return (
    <Group title="Your team">
      <View style={{ padding: 14, gap: 12 }}>
        {myRegisteredTeams.map((team) => (
          <View key={team.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text variant="strong" style={{ flex: 1 }}>
              {team.name} is registered
            </Text>
            {t.status === 'registration' && (
              <Button
                label="Withdraw"
                variant="danger"
                size="md"
                loading={withdraw.isPending}
                onPress={() =>
                  Alert.alert(`Withdraw ${team.name}?`, 'You can register again while registration is open.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Withdraw', style: 'destructive', onPress: () => withdraw.mutate({ tournamentId: t.id, teamId: team.id }, { onSuccess: () => toast(`${team.name} withdrew.`), onError: (e) => toast(messageOf(e), 'error') }) },
                  ])
                }
              />
            )}
          </View>
        ))}
        {allowed ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {eligibleTeams.map((team) => (
                <Chip key={team.id} label={team.name} selected={teamId === team.id} onPress={() => setTeamId(team.id)} />
              ))}
            </View>
            <Button
              label="Register team"
              disabled={!teamId}
              loading={register.isPending}
              onPress={() => register.mutate({ tournamentId: t.id, teamId }, { onSuccess: () => toast('Your team is registered. You’ll be told when the draw is made.'), onError: (e) => toast(messageOf(e), 'error') })}
              testID="register-team"
            />
          </>
        ) : (
          reason && (
            <Text variant="small" color="textMuted">
              {reason}
            </Text>
          )
        )}
      </View>
    </Group>
  );
}

/** The host: draw the fixtures, or call the tournament off. */
function HostActions({ t }: { t: TournamentDetail }) {
  const toast = useToast();
  const draw = useDraw();
  const cancel = useCancelTournament();
  if (!t.isOrganizer) return null;
  return (
    <Group title="Host">
      <View style={{ padding: 14, gap: 10 }}>
        {t.status === 'registration' &&
          (t.generate.allowed ? (
            <Button
              label={t.format === 'league' ? 'Close registration and draw fixtures' : 'Close registration and draw the bracket'}
              loading={draw.isPending}
              onPress={() =>
                Alert.alert('Close registration and draw?', 'Teams can no longer join or withdraw. Every game gets a date and time, and captains are told.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Draw', onPress: () => draw.mutate(t.id, { onSuccess: () => toast('Fixtures drawn. Captains have been told.'), onError: (e) => toast(messageOf(e), 'error') }) },
                ])
              }
              testID="draw"
            />
          ) : (
            <Text variant="small" color="textMuted">
              {t.generate.reason ?? 'The draw isn’t possible yet.'}
            </Text>
          ))}
        {t.canCancel && (
          <Button
            label="Cancel tournament"
            variant="danger"
            size="md"
            loading={cancel.isPending}
            onPress={() =>
              Alert.alert(`Cancel ${t.name}?`, 'Every captain is told. This can’t be undone.', [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Cancel tournament', style: 'destructive', onPress: () => cancel.mutate(t.id, { onSuccess: () => toast('Tournament cancelled. Captains have been told.', 'info'), onError: (e) => toast(messageOf(e), 'error') }) },
              ])
            }
          />
        )}
      </View>
    </Group>
  );
}

function FixtureRow({ t, f, last }: { t: TournamentDetail; f: Fixture; last: boolean }) {
  const { colors } = useTheme();
  const toast = useToast();
  const score = useScore();
  const move = useMoveGame();
  const [mode, setMode] = useState<'none' | 'score' | 'move'>('none');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [date, setDate] = useState(f.scheduledAt?.slice(0, 10) ?? t.startDate);
  const [time, setTime] = useState(f.scheduledAt?.slice(11, 16) ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const host = t.isOrganizer && t.status === 'in_progress' && !f.bye;
  const side = (s: Fixture['a']) => s?.teamName ?? (f.bye ? 'Bye' : 'To be decided');
  const won = (s: Fixture['a']) => !!s && f.winnerId === s.teamId;

  const saveScore = () => {
    const p = scoreProblem(a, b, t.format === 'knockout');
    if (p) return setProblem(p);
    setProblem(null);
    score.mutate(
      { tournamentId: t.id, fixtureId: f.id, scoreA: Number(a), scoreB: Number(b) },
      { onSuccess: () => { toast('Result saved. Captains have been told.'); setMode('none'); }, onError: (e) => setProblem(messageOf(e)) },
    );
  };
  const saveMove = () => {
    const at = normaliseTime(time);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) return setProblem('Use a date like 2027-01-31 and a 24-hour time like 18:00.');
    if (date < t.startDate || date > t.endDate) return setProblem(`Choose a day from ${formatDay(t.startDate)} to ${formatDay(t.endDate)}.`);
    setProblem(null);
    move.mutate(
      { tournamentId: t.id, fixtureId: f.id, date, time: at },
      { onSuccess: () => { toast('Game moved. Both captains have been told.'); setMode('none'); }, onError: (e) => setProblem(messageOf(e)) },
    );
  };

  return (
    <View style={{ padding: 14, gap: 8, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="strong" color={won(f.a) ? 'pitch' : 'text'}>
            {side(f.a)}
          </Text>
          <Text variant="strong" color={won(f.b) ? 'pitch' : 'text'}>
            {side(f.b)}
          </Text>
        </View>
        {f.state === 'completed' && !f.bye ? (
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text variant="strong">{f.scoreA}</Text>
            <Text variant="strong">{f.scoreB}</Text>
          </View>
        ) : f.scheduledAt ? (
          <Text variant="small" color="textMuted">
            {formatDay(f.scheduledAt.slice(0, 10))}, {formatTime(f.scheduledAt.slice(11, 16))}
          </Text>
        ) : null}
      </View>
      {host && f.state !== 'completed' && mode === 'none' && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {f.state === 'ready' && (
            <View style={{ flex: 1 }}>
              <Button label="Enter result" size="md" onPress={() => setMode('score')} testID={`score-${f.id}`} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button label="Move game" variant="secondary" size="md" onPress={() => setMode('move')} testID={`move-${f.id}`} />
          </View>
        </View>
      )}
      {mode === 'score' && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input label={side(f.a)} value={a} onChangeText={setA} keyboardType="number-pad" maxLength={2} />
            </View>
            <View style={{ flex: 1 }}>
              <Input label={side(f.b)} value={b} onChangeText={setB} keyboardType="number-pad" maxLength={2} />
            </View>
          </View>
          <Text variant="small" color="textFaint">
            Results are final once saved.
          </Text>
          {problem && <Notice>{problem}</Notice>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="Back" variant="secondary" size="md" onPress={() => { setMode('none'); setProblem(null); }} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Save result" size="md" loading={score.isPending} onPress={saveScore} testID="save-score" />
            </View>
          </View>
        </View>
      )}
      {mode === 'move' && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input label="Day" value={date} onChangeText={setDate} keyboardType="numbers-and-punctuation" maxLength={10} />
            </View>
            <View style={{ flex: 1 }}>
              <Input label="Time" value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="18:00" />
            </View>
          </View>
          {problem && <Notice>{problem}</Notice>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="Back" variant="secondary" size="md" onPress={() => { setMode('none'); setProblem(null); }} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Move" size="md" loading={move.isPending} onPress={saveMove} testID="save-move" />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

function Standings({ t }: { t: TournamentDetail }) {
  const { colors } = useTheme();
  if (!t.standings?.length) return null;
  return (
    <Group title="Table">
      {t.standings.map((r, i) => (
        <View key={r.teamId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: i === t.standings!.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
          <Text variant="strong" style={{ width: 22 }}>
            {i + 1}
          </Text>
          <Text variant="strong" style={{ flex: 1 }}>
            {r.teamName}
          </Text>
          <Text variant="small" color="textFaint">
            P{r.played} W{r.won} D{r.drawn} L{r.lost} GD {r.goalDifference > 0 ? '+' : ''}
            {r.goalDifference}
          </Text>
          <Text variant="strong" style={{ width: 36, textAlign: 'right' }}>
            {r.points}
          </Text>
        </View>
      ))}
    </Group>
  );
}

export default function TournamentScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { data: t, error, refetch } = useTournament(id);
  if (!t) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: t.name }} />
      {t.champion && (
        <Notice tone="success">{`Champion: ${t.champion.teamName}`}</Notice>
      )}
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Badge label={statusLabels[t.status]} tone={statusTones[t.status]} />
          <Badge label={t.sportName} tone="brand" />
          <Badge label={t.format === 'league' ? 'League' : 'Knockout'} />
          <Badge label={`${t.teamsCount}/${t.maxTeams} teams`} />
        </View>
        <Meta icon={MapPin}>
          {t.facilityName}, {t.area}
        </Meta>
        <Meta icon={CalendarDays}>
          {formatDay(t.startDate)} to {formatDay(t.endDate)}
        </Meta>
        {!!t.description && <Text color="textMuted">{t.description}</Text>}
      </Card>
      <HostActions t={t} />
      <Registration t={t} />
      <Standings t={t} />
      {t.rounds?.map((r) => (
        <Group key={r.round} title={r.name}>
          {r.matches.map((f, i) => (
            <FixtureRow key={f.id} t={t} f={f} last={i === r.matches.length - 1} />
          ))}
        </Group>
      ))}
      <Group title={`Teams (${t.teams.length})`}>
        <View style={{ padding: 14, gap: 6 }}>
          {t.teams.length ? (
            t.teams.map((team) => (
              <Text key={team.teamId}>
                {team.teamName}
                <Text color="textFaint"> · captain {team.captainName}</Text>
              </Text>
            ))
          ) : (
            <Text color="textFaint">No teams yet.</Text>
          )}
        </View>
      </Group>
    </Screen>
  );
}
