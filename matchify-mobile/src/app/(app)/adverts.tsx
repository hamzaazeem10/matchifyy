import { Megaphone, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import { advertProblems, MAX_ADVERT_DAYS, useMyAdverts, useSaveAdvert, useWithdrawAdvert, type Advert, type AdvertInput } from '@/api/more';
import { useOwnFacilities } from '@/api/owner';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { pkDate } from '@/lib/format';

function AdvertForm({ editing, onDone }: { editing?: Advert; onDone: () => void }) {
  const toast = useToast();
  const facilities = useOwnFacilities();
  const save = useSaveAdvert();
  const visible = (facilities.data ?? []).filter((f) => f.approvalStatus === 'approved');
  const [v, setV] = useState<AdvertInput>(() =>
    editing
      ? { title: editing.title, body: editing.body, facilityId: editing.facilityId ?? null, linkUrl: editing.linkUrl ?? '', startsOn: editing.startsOn, endsOn: editing.endsOn }
      : { title: '', body: '', facilityId: null, linkUrl: '', startsOn: pkDate(1), endsOn: pkDate(14) },
  );
  const [errors, setErrors] = useState<ReturnType<typeof advertProblems>>({});
  const set = <K extends keyof AdvertInput>(k: K, value: AdvertInput[K]) => setV((x) => ({ ...x, [k]: value }));
  const submit = () => {
    const problems = advertProblems(v, pkDate(0), { needsFacility: true, keepStart: editing?.startsOn });
    setErrors(problems);
    if (Object.keys(problems).length) return;
    save.mutate(
      { advertId: editing?.id, input: v },
      {
        onSuccess: () => {
          toast('Sent for approval. An admin checks it before players see it.');
          onDone();
        },
        onError: (e) => toast(messageOf(e), 'error'),
      },
    );
  };
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">{editing ? 'Edit advert' : 'New advert'}</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Text variant="smallStrong">Which facility?</Text>
      {visible.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {visible.map((f) => (
            <Chip key={f.id} label={f.name} selected={v.facilityId === f.id} onPress={() => set('facilityId', f.id)} />
          ))}
        </View>
      ) : (
        <Notice tone="info">You can advertise a facility once an admin has approved it.</Notice>
      )}
      {errors.facilityId && (
        <Text variant="small" color="danger">
          {errors.facilityId}
        </Text>
      )}
      <Input label="Title" value={v.title} onChangeText={(t) => set('title', t)} error={errors.title} maxLength={80} />
      <Input label="Text" value={v.body} onChangeText={(t) => set('body', t)} error={errors.body} maxLength={400} multiline hint="15 to 400 characters" />
      <Input label="Link (optional)" value={v.linkUrl ?? ''} onChangeText={(t) => set('linkUrl', t)} error={errors.linkUrl} autoCapitalize="none" keyboardType="url" placeholder="https://" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="First day" value={v.startsOn} onChangeText={(t) => set('startsOn', t)} error={errors.startsOn} placeholder="YYYY-MM-DD" maxLength={10} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="Last day" value={v.endsOn} onChangeText={(t) => set('endsOn', t)} error={errors.endsOn} placeholder="YYYY-MM-DD" maxLength={10} />
        </View>
      </View>
      <Text variant="small" color="textFaint">
        An advert runs for up to {MAX_ADVERT_DAYS} days. Players see it, always marked as an advert, once an admin approves it.
      </Text>
      <Button label={editing ? 'Save and send for approval' : 'Send for approval'} loading={save.isPending} onPress={submit} />
    </Card>
  );
}

/** A venue owner's adverts: write, edit, withdraw (website: Adverts). */
export default function Adverts() {
  const toast = useToast();
  const { data, error, refetch } = useMyAdverts();
  const withdraw = useWithdrawAdvert();
  const [form, setForm] = useState<{ editing?: Advert } | null>(null);
  const confirmWithdraw = (a: Advert) =>
    Alert.alert('Withdraw this advert?', 'Players stop seeing it. You can’t bring it back, but you can write a new one.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Withdraw', style: 'destructive', onPress: () => withdraw.mutate(a.id, { onSuccess: () => toast('Advert withdrawn'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <Screen onRefresh={refetch}>
      {form ? <AdvertForm key={form.editing?.id ?? 'new'} editing={form.editing} onDone={() => setForm(null)} /> : <Button label="New advert" icon={Plus} onPress={() => setForm({})} />}
      {data ? (
        data.length ? (
          data.map((a) => (
            <AdvertCard key={a.id} a={a}>
              {a.status !== 'withdrawn' && !a.ended && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button label="Edit" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setForm({ editing: a })} />
                  <Button label="Withdraw" variant="danger" size="md" style={{ flex: 1 }} onPress={() => confirmWithdraw(a)} />
                </View>
              )}
            </AdvertCard>
          ))
        ) : (
          <EmptyState icon={Megaphone} title="No adverts yet" message="Tell players about offers, coaching or new courts. An admin checks each advert first." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
