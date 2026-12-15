import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { priorityTone, ticketCategories, ticketStatusLabels, useTicket, useUpdateTicket, type TicketCategory, type TicketStatus } from '@/api/more';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatStamp } from '@/lib/format';
import { isAdmin } from '@/lib/roles';

/** One ticket, with the chat it came from; admins move it on and reply (website: Support). */
export default function Ticket() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const toast = useToast();
  const { data: t, error, refetch } = useTicket(id);
  const update = useUpdateTicket();
  const [status, setStatus] = useState<TicketStatus | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string>();
  if (!t) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const next = status ?? t.status;
  const save = () => {
    if (next === 'resolved' && note.trim().length < 5) return setNoteError('Write a short reply for the user (at least 5 characters).');
    setNoteError(undefined);
    update.mutate(
      { ticketId: t.id, status: next, note: note.trim() || undefined },
      {
        onSuccess: () => {
          toast(next === 'resolved' ? 'Ticket resolved; the user is told' : 'Ticket updated');
          setNote('');
          setStatus(null);
        },
        onError: (e) => toast(messageOf(e), 'error'),
      },
    );
  };
  return (
    <Screen onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Ticket' }} />
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Badge label={ticketStatusLabels[t.status]} tone={t.status === 'resolved' ? 'success' : 'warning'} />
          <Badge label={`${t.priority} priority`} tone={priorityTone[t.priority]} />
          {t.escalated && <Badge label="Wants a person" tone="danger" />}
        </View>
        <Text variant="heading">{t.subject}</Text>
        <Text variant="small" color="textFaint">
          {ticketCategories[t.category as TicketCategory] ?? t.category} · opened {formatStamp(t.createdAt)}
          {t.user ? ` · ${t.user.name} (${t.user.email})` : ''}
        </Text>
      </View>
      <Card>
        <Text>{t.description}</Text>
      </Card>
      {!!t.resolutionNote && (
        <Notice tone="success">
          Reply from support: {t.resolutionNote}
        </Notice>
      )}
      {!!t.transcript?.length && (
        <Card style={{ gap: 8 }}>
          <Text variant="smallStrong">The chat it came from</Text>
          {t.transcript.map((m) => (
            <Text key={m.id} variant="small" color={m.sender === 'user' ? 'text' : 'textMuted'}>
              {m.sender === 'user' ? 'User: ' : 'Assistant: '}
              {m.text}
            </Text>
          ))}
        </Card>
      )}
      {isAdmin(role) && (
        <Card style={{ gap: 10 }}>
          <Text variant="heading">Answer</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['open', 'in_progress', 'resolved'] as const).map((s) => (
              <Chip key={s} label={ticketStatusLabels[s]} selected={next === s} onPress={() => setStatus(s)} />
            ))}
          </View>
          <Input label={next === 'resolved' ? 'Reply to the user' : 'Note to the user (optional)'} value={note} onChangeText={setNote} error={noteError} multiline maxLength={1000} />
          <Button label="Save" loading={update.isPending} onPress={save} />
        </Card>
      )}
    </Screen>
  );
}
