import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { policyProblem, usePolicy, useSavePolicy, type CancellationPolicy } from '@/api/ownerBusiness';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';

type Draft = { freeHours: string; tiers: { hoursBefore: string; refundPercent: string }[] };

const toDraft = (p: CancellationPolicy): Draft => ({
  freeHours: String(p.freeHours),
  tiers: p.tiers.map((t) => ({ hoursBefore: String(t.hoursBefore), refundPercent: String(t.refundPercent) })),
});
/** Blank or non-numbers become NaN, which policyProblem refuses with a clear message. */
const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
const fromDraft = (d: Draft): CancellationPolicy => ({
  freeHours: num(d.freeHours),
  tiers: d.tiers.map((t) => ({ hoursBefore: num(t.hoursBefore), refundPercent: num(t.refundPercent) })),
});

/** In words, the way players see it before they cancel. */
function describe(p: CancellationPolicy): string {
  if (policyProblem(p)) return '';
  const parts = [p.freeHours > 0 ? `Full refund until ${p.freeHours} hours before the start.` : 'No free cancellation.'];
  for (const t of p.tiers) parts.push(`${t.refundPercent}% back until ${t.hoursBefore} ${t.hoursBefore === 1 ? 'hour' : 'hours'} before.`);
  parts.push('After that, nothing back.');
  return parts.join(' ');
}

function PolicyForm({ facilityId, initial, custom }: { facilityId: string; initial: CancellationPolicy; custom: boolean }) {
  const toast = useToast();
  const save = useSavePolicy();
  const [draft, setDraft] = useState<Draft>(toDraft(initial));
  const [error, setError] = useState<string | null>(null);
  const policy = fromDraft(draft);
  const setTier = (i: number, key: 'hoursBefore' | 'refundPercent', value: string) =>
    setDraft((d) => ({ ...d, tiers: d.tiers.map((t, j) => (j === i ? { ...t, [key]: value } : t)) }));
  const submit = () => {
    const problem = policyProblem(policy);
    if (problem) return setError(problem);
    setError(null);
    save.mutate(
      { facilityId, policy },
      {
        onSuccess: () => {
          toast('Cancellation policy saved. It applies to new bookings; existing ones keep the policy they were made under.');
          router.back();
        },
        onError: (e) => setError(messageOf(e)),
      },
    );
  };
  return (
    <View style={{ gap: 16 }}>
      {!custom && <Notice tone="info">This venue uses the standard policy. Save to give it its own.</Notice>}
      <Input
        label="Free cancellation until (hours before the start)"
        value={draft.freeHours}
        onChangeText={(v) => setDraft((d) => ({ ...d, freeHours: v }))}
        keyboardType="number-pad"
        maxLength={3}
        hint="0 to 168. Cancelling earlier than this gives a full refund."
      />
      <Text variant="heading">Partial refunds after that</Text>
      {draft.tiers.map((t, i) => (
        <Card key={i} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input label={`Tier ${i + 1}: until (hours before)`} value={t.hoursBefore} onChangeText={(v) => setTier(i, 'hoursBefore', v)} keyboardType="number-pad" maxLength={3} />
            </View>
            <View style={{ flex: 1 }}>
              <Input label="Refund (%)" value={t.refundPercent} onChangeText={(v) => setTier(i, 'refundPercent', v)} keyboardType="number-pad" maxLength={2} />
            </View>
          </View>
          <Button label="Remove tier" variant="ghost" size="md" onPress={() => setDraft((d) => ({ ...d, tiers: d.tiers.filter((_, j) => j !== i) }))} />
        </Card>
      ))}
      {draft.tiers.length < 4 && (
        <Button label="Add a partial-refund tier" variant="secondary" size="md" onPress={() => setDraft((d) => ({ ...d, tiers: [...d.tiers, { hoursBefore: '', refundPercent: '' }] }))} testID="add-tier" />
      )}
      {!!describe(policy) && (
        <Card>
          <Text variant="small" color="textMuted">
            Players see: {describe(policy)}
          </Text>
        </Card>
      )}
      {error && <Notice>{error}</Notice>}
      <Button label="Save policy" loading={save.isPending} onPress={submit} testID="save-policy" />
    </View>
  );
}

/** One facility's cancellation policy (?id=): the free window and up to four partial-refund tiers. */
export default function PolicyScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { data, error, refetch } = usePolicy(id);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Cancellation policy' }} />
      {data ? (
        data.editable ? (
          <PolicyForm facilityId={id} initial={data.policy} custom={data.custom} />
        ) : (
          <Notice tone="info">
            {`Players get a full refund until ${data.policy.freeHours} hours before the start. Custom policies need a database update that hasn’t been applied yet.`}
          </Notice>
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards height={70} />
      )}
    </Screen>
  );
}
