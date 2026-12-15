import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { scoreProblems, useAskScorer, usePlayerDirectory, useRecordScore, useRemoveScorer, type ScoreResult, type ScorecardView } from '@/api/more';
import { useScorecard } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useDebounced } from '@/lib/useDebounced';

/** The recorded result, as a scoreboard. */
export function Scoreboard({ result }: { result: ScoreResult }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <Text variant="strong" style={{ flex: 1, textAlign: 'right' }}>
          {result.teamA}
        </Text>
        <Text variant="stat">
          {result.scoreA} – {result.scoreB}
        </Text>
        <Text variant="strong" style={{ flex: 1 }}>
          {result.teamB}
        </Text>
      </View>
      {!!result.notes && (
        <Text variant="small" color="textMuted" center>
          {result.notes}
        </Text>
      )}
      <Text variant="small" color="textFaint" center>
        Recorded by {result.recordedBy}
      </Text>
    </View>
  );
}

/** Enter or correct a score; the same checks as the API. */
export function ScoreForm({ initial, busy, onSubmit }: { initial?: ScoreResult | null; busy: boolean; onSubmit: (input: { teamA: string; teamB: string; scoreA: number; scoreB: number; notes: string }) => void }) {
  const [v, setV] = useState({ teamA: initial?.teamA ?? 'Team A', teamB: initial?.teamB ?? 'Team B', scoreA: String(initial?.scoreA ?? ''), scoreB: String(initial?.scoreB ?? ''), notes: initial?.notes ?? '' });
  const [errors, setErrors] = useState<ReturnType<typeof scoreProblems>>({});
  const set = (k: keyof typeof v, value: string) => setV((x) => ({ ...x, [k]: value }));
  const submit = () => {
    const problems = scoreProblems(v);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    onSubmit({ teamA: v.teamA.trim(), teamB: v.teamB.trim(), scoreA: Number(v.scoreA), scoreB: Number(v.scoreB), notes: v.notes.trim() });
  };
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 2 }}>
          <Input label="First side" value={v.teamA} onChangeText={(t) => set('teamA', t)} error={errors.teamA} maxLength={60} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Score" value={v.scoreA} onChangeText={(t) => set('scoreA', t)} error={errors.scoreA} keyboardType="number-pad" maxLength={4} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 2 }}>
          <Input label="Second side" value={v.teamB} onChangeText={(t) => set('teamB', t)} error={errors.teamB} maxLength={60} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Score" value={v.scoreB} onChangeText={(t) => set('scoreB', t)} error={errors.scoreB} keyboardType="number-pad" maxLength={4} />
        </View>
      </View>
      <Input label="Notes (optional)" value={v.notes} onChangeText={(t) => set('notes', t)} error={errors.notes} maxLength={500} multiline />
      <Button label={initial ? 'Correct the score' : 'Save the score'} loading={busy} onPress={submit} />
    </View>
  );
}

function PickScorer({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const me = useUser();
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 350);
  const people = usePlayerDirectory(debounced, 'all', 'all', debounced.length >= 2);
  const ask = useAskScorer();
  const found = (people.data?.pages[0]?.data ?? []).filter((p) => p.id !== me.id).slice(0, 6);
  return (
    <View style={{ gap: 8 }}>
      <Input label="Ask someone to keep the score" value={search} onChangeText={setSearch} placeholder="Search a player by name" autoCapitalize="words" />
      {debounced.length >= 2 &&
        (found.length ? (
          found.map((p, i) => (
            <Row
              key={p.id}
              label={p.name}
              detail="Tap to ask"
              last={i === found.length - 1}
              onPress={() =>
                ask.mutate(
                  { bookingId, scorerId: p.id },
                  { onSuccess: () => toast(`${p.name} has been asked`), onError: (e) => toast(messageOf(e), 'error') },
                )
              }
            />
          ))
        ) : (
          <Text variant="small" color="textFaint">
            {people.isFetching ? 'Searching…' : 'No players match.'}
          </Text>
        ))}
    </View>
  );
}

const statusText: Record<NonNullable<ScorecardView['scorerStatus']>, string> = { requested: 'Waiting for an answer', accepted: 'Accepted', declined: 'Declined' };

/**
 * The score of a booking. The player who booked picks a scorer; the venue (owner or staff) can record or correct the
 * score once the game has started. The API checks who may do what.
 */
export function ScorePanel({ bookingId, mode, canChooseScorer, started }: { bookingId: string; mode: 'booker' | 'venue'; canChooseScorer: boolean; started: boolean }) {
  const toast = useToast();
  const { data, error } = useScorecard(bookingId);
  const remove = useRemoveScorer();
  const record = useRecordScore();
  if (error || !data) return null;
  const onError = (e: unknown) => toast(messageOf(e), 'error');
  return (
    <Card style={{ gap: 12 }}>
      <Text variant="heading">Score</Text>
      {data.result && <Scoreboard result={data.result} />}
      {data.scorer && (
        <View style={{ gap: 6 }}>
          <Text variant="small" color="textMuted">
            Scorer: {data.scorer.name} · {data.scorerStatus ? statusText[data.scorerStatus] : ''}
          </Text>
          {mode === 'booker' && !data.result && (
            <Button label="Remove the scorer" variant="secondary" size="md" loading={remove.isPending} onPress={() => remove.mutate(bookingId, { onSuccess: () => toast('Scorer removed'), onError })} />
          )}
        </View>
      )}
      {mode === 'booker' && canChooseScorer && !data.result && (!data.scorer || data.scorerStatus === 'declined') && <PickScorer bookingId={bookingId} />}
      {mode === 'venue' &&
        (started ? (
          <ScoreForm initial={data.result} busy={record.isPending} onSubmit={(input) => record.mutate({ bookingId, input }, { onSuccess: () => toast('Score saved'), onError })} />
        ) : (
          <Notice tone="info">The score can be recorded once the game has started.</Notice>
        ))}
      {mode === 'booker' && !data.scorer && !data.result && !canChooseScorer && (
        <Text variant="small" color="textFaint">
          No score recorded.
        </Text>
      )}
    </Card>
  );
}
