import { router } from 'expo-router';
import { LifeBuoy, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { priorityTone, ticketCategories, ticketStatusLabels, useCreateTicket, useTickets, type SupportTicket, type TicketCategory, type TicketStatus } from '@/api/more';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';
import { isAdmin } from '@/lib/roles';

function NewTicket({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const create = useCreateTicket();
  const [category, setCategory] = useState<TicketCategory>('booking');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<{ subject?: string; description?: string }>({});
  const submit = () => {
    const e: typeof errors = {};
    if (subject.trim().length < 5) e.subject = 'Give the problem a short title (at least 5 characters).';
    if (description.trim().length < 10) e.description = 'Describe what happened (at least 10 characters).';
    setErrors(e);
    if (Object.keys(e).length) return;
    create.mutate(
      { category, subject: subject.trim(), description: description.trim() },
      {
        onSuccess: () => {
          toast('Ticket sent. The support team will answer here and in your notifications.');
          onDone();
        },
        onError: (err) => toast(messageOf(err), 'error'),
      },
    );
  };
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">New ticket</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Text variant="smallStrong">What is it about?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(Object.keys(ticketCategories) as TicketCategory[]).map((c) => (
          <Chip key={c} label={ticketCategories[c]} selected={category === c} onPress={() => setCategory(c)} />
        ))}
      </View>
      <Input label="Title" value={subject} onChangeText={setSubject} error={errors.subject} maxLength={120} />
      <Input label="What happened?" value={description} onChangeText={setDescription} error={errors.description} maxLength={2000} multiline />
      <Button label="Send ticket" loading={create.isPending} onPress={submit} />
    </Card>
  );
}

function TicketCard({ t, admin }: { t: SupportTicket; admin: boolean }) {
  return (
    <Card onPress={() => router.push(`/support/${t.id}`)} label={t.subject} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Badge label={ticketStatusLabels[t.status]} tone={t.status === 'resolved' ? 'success' : t.status === 'in_progress' ? 'info' : 'warning'} />
        <Badge label={`${t.priority[0]!.toUpperCase()}${t.priority.slice(1)} priority`} tone={priorityTone[t.priority]} />
        {t.escalated && <Badge label="Wants a person" tone="danger" />}
      </View>
      <Text variant="strong">{t.subject}</Text>
      <Text variant="small" color="textMuted" numberOfLines={2}>
        {t.description}
      </Text>
      <Text variant="small" color="textFaint">
        {admin && t.user ? `${t.user.name} · ` : ''}
        {ticketCategories[t.category as TicketCategory] ?? t.category} · {formatAgo(t.createdAt)}
      </Text>
    </Card>
  );
}

/** Support tickets: anyone raises and follows theirs; admins see and answer all of them (website: Support). */
export default function Support() {
  const { role } = useUser();
  const admin = isAdmin(role);
  const [status, setStatus] = useState<TicketStatus | 'all'>(admin ? 'open' : 'all');
  const [writing, setWriting] = useState(false);
  const { data, error, refetch } = useTickets(status);
  return (
    <Screen onRefresh={refetch}>
      {!admin && (writing ? <NewTicket onDone={() => setWriting(false)} /> : <Button label="New ticket" icon={Plus} onPress={() => setWriting(true)} />)}
      {!admin && <Notice tone="info">You can also raise a ticket from Ask Matchify: it attaches the chat so we see what happened.</Notice>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['all', 'open', 'in_progress', 'resolved'] as const).map((s) => (
          <Chip key={s} label={s === 'all' ? 'All' : ticketStatusLabels[s]} selected={status === s} onPress={() => setStatus(s)} />
        ))}
      </View>
      {data ? (
        data.length ? (
          data.map((t) => <TicketCard key={t.id} t={t} admin={admin} />)
        ) : (
          <EmptyState icon={LifeBuoy} title="No tickets" message={admin ? 'Nothing waiting here.' : 'When you report a problem, you can follow it here.'} />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
