import { router } from 'expo-router';
import { Swords } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { useActOnChallenge, useBlockRival, useChallenge, usePlayerRivals, useRivalOptIn, useRivals, useUnblockRival, type Challenge, type ChallengeAction, type ChallengeStage, type Rival, type SlotSuggestion } from '@/api/ai';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo, formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

const TIER = { casual: 'Casual rivals', regular: 'Regular rivals', top: 'Top rivals' } as const;

const STAGE: Record<ChallengeStage, (c: Challenge) => string> = {
  pending: (c) => (c.direction === 'incoming' ? 'Pick a time, or decline.' : `Waiting for ${c.rival.name} to answer.`),
  awaiting_booking: () => 'Accepted. One of the captains needs to book the court; until then someone else could take it.',
  booked: () => 'Accepted, and the court is booked. Good luck!',
  awaiting_result: () => 'The game has been played. Record the score.',
  result_pending: (c) => (c.result?.recordedByMe ? `Waiting for ${c.rival.name}’s captain to confirm the score.` : `${c.rival.name}’s captain recorded the score. Confirm it, or say it’s wrong.`),
  played: () => 'Played. It counts in your head-to-head record.',
  declined: () => 'Declined.',
  cancelled: () => 'Cancelled.',
  expired: () => 'Expired: the offered times passed without a booking.',
};

const slotTitle = (s: SlotSuggestion) => `${formatDay(s.date)}, ${formatTimeRange(s.startTime, s.endTime)}`;

/** One offered time, to tick. */
function SlotChoice({ s, selected, onPress }: { s: SlotSuggestion; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const gone = s.available === false;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={slotTitle(s)}
      accessibilityState={{ checked: selected, disabled: gone }}
      disabled={gone}
      onPress={onPress}
      style={{ borderRadius: radius.xl, borderWidth: 1.5, borderColor: selected ? colors.brand : colors.border, backgroundColor: selected ? colors.brandSoft : 'transparent', padding: 12, opacity: gone ? 0.5 : 1 }}
    >
      <Text variant="strong" color={selected ? 'brand' : 'text'}>
        {slotTitle(s)}
      </Text>
      <Text variant="small" color="textMuted">
        {gone ? 'No longer free' : `${s.facilityName} · ${s.courtName} · ${formatPKR(s.price)}`}
      </Text>
    </Pressable>
  );
}

function Score({ c, busy, onSend }: { c: Challenge; busy: boolean; onSend: (mine: number, theirs: number) => void }) {
  const [mine, setMine] = useState('');
  const [theirs, setTheirs] = useState('');
  const valid = (v: string) => /^\d{1,2}$/.test(v);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label={c.myTeam.name} value={mine} onChangeText={setMine} keyboardType="number-pad" maxLength={2} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label={c.rival.name} value={theirs} onChangeText={setTheirs} keyboardType="number-pad" maxLength={2} />
        </View>
      </View>
      <Button label="Record score" size="md" loading={busy} disabled={!valid(mine) || !valid(theirs)} onPress={() => onSend(Number(mine), Number(theirs))} />
    </View>
  );
}

function ChallengeCard({ c, captain }: { c: Challenge; captain: boolean }) {
  const toast = useToast();
  const act = useActOnChallenge();
  const [slot, setSlot] = useState(c.proposedSlots.find((s) => s.available !== false)?.slotId ?? null);
  const send = (action: ChallengeAction, done: string) => act.mutate({ id: c.id, ...action }, { onSuccess: () => toast(done), onError: (e) => toast(messageOf(e), 'error') });
  const cancel = () =>
    Alert.alert('Cancel this rematch?', `${c.rival.name} is told.`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel rematch', style: 'destructive', onPress: () => send({ action: 'cancel' }, 'Rematch cancelled.') },
    ]);
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 4 }}>
        <Text variant="strong">{c.direction === 'incoming' ? `${c.rival.name} challenged ${c.myTeam.name}` : `${c.myTeam.name} challenged ${c.rival.name}`}</Text>
        <Text variant="small" color="textMuted">
          {STAGE[c.stage](c)}
        </Text>
        <Text variant="small" color="textFaint">
          {c.sport ? `${c.sport.name} · ` : ''}
          {formatAgo(c.createdAt)}
        </Text>
        {c.message && <Text variant="small">“{c.message}”</Text>}
      </View>
      {c.chosenSlot && (
        <Text variant="small">
          {slotTitle(c.chosenSlot)} · {c.chosenSlot.facilityName}, {c.chosenSlot.courtName}
        </Text>
      )}
      {c.result && (
        <Text variant="strong">
          {c.myTeam.name} {c.result.myScore} – {c.result.rivalScore} {c.rival.name}
        </Text>
      )}
      {captain && c.stage === 'pending' && c.direction === 'incoming' && (
        <>
          {c.proposedSlots.map((s) => (
            <SlotChoice key={s.slotId} s={s} selected={slot === s.slotId} onPress={() => setSlot(s.slotId)} />
          ))}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="Accept" size="md" disabled={!slot} loading={act.isPending} onPress={() => slot && send({ action: 'accept', slotId: slot }, 'Rematch accepted. Book the court next.')} testID={`accept-challenge-${c.id}`} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Decline" variant="secondary" size="md" disabled={act.isPending} onPress={() => send({ action: 'decline' }, 'Challenge declined.')} testID={`decline-challenge-${c.id}`} />
            </View>
          </View>
        </>
      )}
      {captain && c.stage === 'awaiting_booking' && c.chosenSlot && <Button label="Book the court" size="md" onPress={() => router.push(`/facility/${c.chosenSlot!.facilityId}`)} />}
      {captain && c.direction === 'outgoing' && (c.stage === 'pending' || c.stage === 'awaiting_booking') && <Button label="Cancel challenge" variant="ghost" size="md" disabled={act.isPending} onPress={cancel} />}
      {captain && c.stage === 'awaiting_result' && <Score c={c} busy={act.isPending} onSend={(myScore, rivalScore) => send({ action: 'result', myScore, rivalScore }, 'Score recorded. The other captain confirms it.')} />}
      {captain && c.stage === 'result_pending' && !c.result?.recordedByMe && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button label="Confirm score" size="md" loading={act.isPending} onPress={() => send({ action: 'confirm' }, 'Result confirmed.')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button label="That’s wrong" variant="secondary" size="md" disabled={act.isPending} onPress={() => send({ action: 'dispute' }, 'Sent back to the other captain.')} />
          </View>
        </View>
      )}
    </Card>
  );
}

function RivalCard({ r }: { r: Rival }) {
  const toast = useToast();
  const challenge = useChallenge();
  const block = useBlockRival();
  const slots = r.suggestion?.slots ?? [];
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const send = () =>
    challenge.mutate(
      { teamId: r.myTeam.id, rivalTeamId: r.rival.id, slotIds: chosen, ...(message.trim() ? { message: message.trim() } : {}) },
      {
        onSuccess: () => {
          setOpen(false);
          toast(`Challenge sent to ${r.rival.name}.`);
        },
        onError: (e) => toast(messageOf(e), 'error'),
      },
    );
  const askBlock = () =>
    Alert.alert(`Block ${r.rival.name}?`, `They won’t be able to challenge ${r.myTeam.name}, and challenges waiting for an answer are closed. You can unblock them here at any time.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => block.mutate({ teamId: r.myTeam.id, rivalTeamId: r.rival.id }, { onSuccess: () => toast(`${r.rival.name} blocked.`, 'info'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {r.myTeam.name} vs {r.rival.name}
        </Text>
        <Badge label={TIER[r.tier]} tone="brand" />
      </View>
      <Text variant="small" color="textMuted">
        {r.sport.name} · {r.record.wins} won, {r.record.losses} lost, {r.record.draws} drawn of {r.record.played} · last played {formatAgo(r.lastPlayed)}
      </Text>
      {r.openChallengeId && (
        <Text variant="small" color="warning">
          A rematch is already being arranged: see Challenges.
        </Text>
      )}
      {r.myTeam.isCaptain && r.active && !r.openChallengeId && r.suggestion === null && (
        <Text variant="small" color="textFaint">
          No free times suit both teams in the next week. Check back soon.
        </Text>
      )}
      {open && r.suggestion && (
        <View style={{ gap: 10 }}>
          <Text variant="small" color="textMuted">
            At {r.suggestion.facilityName} ({r.suggestion.area}). Offer up to three times:
          </Text>
          {slots.map((s) => (
            <SlotChoice key={s.slotId} s={s} selected={chosen.includes(s.slotId)} onPress={() => setChosen((now) => (now.includes(s.slotId) ? now.filter((x) => x !== s.slotId) : [...now, s.slotId].slice(0, 3)))} />
          ))}
          <Input label="Message (optional)" value={message} onChangeText={setMessage} maxLength={300} />
          <Button label="Send challenge" icon={Swords} size="md" disabled={!chosen.length} loading={challenge.isPending} onPress={send} testID={`send-challenge-${r.rival.id}`} />
        </View>
      )}
      {r.myTeam.isCaptain && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {slots.length > 0 && !open && !r.openChallengeId && (
            <Button
              label="Challenge to a rematch"
              size="md"
              onPress={() => {
                setChosen(slots.slice(0, 3).map((s) => s.slotId));
                setOpen(true);
              }}
              testID={`challenge-${r.rival.id}`}
            />
          )}
          <Button label="Block" variant="ghost" size="md" loading={block.isPending} onPress={askBlock} testID={`block-${r.rival.id}`} />
        </View>
      )}
    </Card>
  );
}

/** Players: the teams their teams keep meeting, and rematches between them (14.6). Only captains act for a team. */
const PLAYER_TIER = { casual: 'Casual', regular: 'Regular', top: 'Top rival' } as const;

/** Player-vs-player rivals from pickup matches (read-only). Nothing is shown when there are none. */
function PlayerRivals() {
  const { data } = usePlayerRivals();
  if (!data?.length) return null;
  return (
    <Group title="Player rivals">
      {data.map((r, i) => (
        <Row
          key={r.player.id}
          label={r.player.name}
          detail={`${PLAYER_TIER[r.tier]} · ${r.sport} · ${r.played} ${r.played === 1 ? 'game' : 'games'}${r.mutual ? ' · rated each other' : ''}`}
          onPress={() => router.push(`/player/${r.player.id}`)}
          last={i === data.length - 1}
        />
      ))}
    </Group>
  );
}

export default function Rivals() {
  const { colors } = useTheme();
  const toast = useToast();
  const { data, error, refetch } = useRivals();
  const optIn = useRivalOptIn();
  const unblock = useUnblockRival();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const leads = (teamId: string) => data.teams.some((t) => t.id === teamId && t.isCaptain);
  const blocked = data.blocked ?? [];
  return (
    <Screen onRefresh={refetch}>
      {data.challenges.length > 0 && (
        <View style={{ gap: 10 }}>
          <Text variant="heading">Challenges</Text>
          {data.challenges.map((c) => (
            <ChallengeCard key={`${c.id}-${c.stage}`} c={c} captain={leads(c.myTeam.id)} />
          ))}
        </View>
      )}
      <View style={{ gap: 10 }}>
        <Text variant="heading">Rivals</Text>
        {data.rivals.length ? (
          data.rivals.map((r) => <RivalCard key={`${r.myTeam.id}-${r.rival.id}`} r={r} />)
        ) : (
          <Card>
            <EmptyState icon={Swords} title="No rivals yet" message={data.optedIn ? 'Play the same team twice, or once in a close game, and they show up here.' : 'Switch rivals on below to see the teams you keep meeting.'} />
          </Card>
        )}
      </View>
      <PlayerRivals />
      {blocked.length > 0 && (
        <Group title="Blocked teams">
          {blocked.map((b, i) => (
            <Row
              key={`${b.teamId}-${b.rival.id}`}
              label={b.rival.name}
              detail={`Blocked by ${data.teams.find((t) => t.id === b.teamId)?.name ?? 'your team'}`}
              right={
                leads(b.teamId) ? (
                  <Button
                    label="Unblock"
                    variant="secondary"
                    size="md"
                    loading={unblock.isPending}
                    onPress={() => unblock.mutate({ teamId: b.teamId, rivalTeamId: b.rival.id }, { onSuccess: () => toast(`${b.rival.name} unblocked.`), onError: (e) => toast(messageOf(e), 'error') })}
                    testID={`unblock-${b.rival.id}`}
                  />
                ) : undefined
              }
              last={i === blocked.length - 1}
            />
          ))}
        </Group>
      )}
      <Group title="Taking part">
        <Row
          label="Take part in rivals"
          detail="Teams you lead appear as rivals and can be challenged."
          right={<Switch accessibilityLabel="Take part in rivals" value={data.optedIn} disabled={optIn.isPending} onValueChange={(on) => optIn.mutate(on, { onError: (e) => toast(messageOf(e), 'error') })} trackColor={{ true: colors.brand, false: colors.borderStrong }} thumbColor="#fff" />}
          last
        />
      </Group>
    </Screen>
  );
}
