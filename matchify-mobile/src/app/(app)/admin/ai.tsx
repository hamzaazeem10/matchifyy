import { BrainCircuit, RefreshCw } from 'lucide-react-native';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import { useAiStatus, useRetrain } from '@/api/more';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatStamp } from '@/lib/format';

const modelNames: Record<string, string> = { noshow: 'No-show prediction', demand: 'Demand forecast', recommend: 'Venue recommendations', chatbot: 'Chat intents' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${Math.round(n * 100)}%`);

/** The AI service, its models and retraining, and the assistant's numbers (website: Admin → AI). */
export default function AdminAi() {
  const toast = useToast();
  const { data, error, refetch } = useAiStatus();
  const retrain = useRetrain();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  const running = data.retraining?.status === 'running';
  const confirm = () =>
    Alert.alert('Retrain the models?', 'They learn again from the latest bookings. A new version goes live only if it scores better than the current one.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Retrain', onPress: () => retrain.mutate(undefined, { onSuccess: () => toast('Retraining started'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  const b = data.behaviour;
  return (
    <Screen onRefresh={refetch}>
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <BrainCircuit size={22} />
          <Text variant="heading" style={{ flex: 1 }}>
            AI service
          </Text>
          <Badge label={data.service.available ? 'Connected' : data.service.configured ? 'Not answering' : 'Not set up'} tone={data.service.available ? 'success' : 'danger'} />
        </View>
        <Text variant="small" color="textMuted">
          {data.service.available ? 'Predictions come from the trained models.' : 'Every AI feature falls back to simpler rules, so the app keeps working.'}
        </Text>
        <Text variant="small" color="textMuted">
          Chat model: {data.llm ? `on (${data.llmProviders?.providers.filter((p) => p.configured).map((p) => p.name).join(', ') || 'configured'})` : 'off, scripted answers only'}
        </Text>
      </Card>
      {running && <Notice tone="info">Retraining is running. This page updates by itself.</Notice>}
      {data.retraining?.errors && Object.keys(data.retraining.errors).length > 0 && <Notice>{Object.entries(data.retraining.errors).map(([m, e]) => `${modelNames[m] ?? m}: ${e}`).join('\n')}</Notice>}
      <Button label={running ? 'Retraining…' : 'Retrain the models'} icon={RefreshCw} loading={retrain.isPending} disabled={running || !data.service.available} onPress={confirm} />
      {data.models && (
        <Group title="Models">
          {Object.entries(data.models).map(([name, m], i, all) => (
            <Row
              key={name}
              label={modelNames[name] ?? name}
              detail={m.live ? `Version ${m.live.version.slice(0, 15)} · trained ${formatStamp(m.live.trained_at)} · ${m.live.reason}` : 'Not trained yet'}
              last={i === all.length - 1}
            />
          ))}
        </Group>
      )}
      {data.data && (
        <Group title="Training data (real rows)">
          {Object.entries(data.data).map(([k, n], i, all) => (
            <Row key={k} label={k.replace(/_/g, ' ')} detail={`${n}${data.realDataTarget?.[k] ? ` of ${data.realDataTarget[k]} needed to stop using synthetic data` : ''}`} last={i === all.length - 1} />
          ))}
        </Group>
      )}
      <Group title="Assistant">
        <Row label="Questions" detail={`${data.assistant.questions} · scripted ${data.assistant.scripted} · language model ${data.assistant.llm} · unsure ${data.assistant.unsure}`} />
        <Row label="Feedback" detail={`${data.assistant.helpful} helpful · ${data.assistant.unhelpful} not helpful`} />
        <Row label="Handed to a person" detail={String(data.assistant.handoffs)} last />
      </Group>
      <Group title="Booking behaviour (anonymised, 60 days)">
        <Row label="Bookings" detail={String(b.bookings ?? '–')} />
        <Row label="Busiest time" detail={`${b.busiest_day !== null ? DAYS[b.busiest_day] : '–'}${b.busiest_hour !== null ? `, ${b.busiest_hour}:00` : ''}`} />
        <Row label="Booked ahead (average)" detail={b.avg_lead_hours !== null ? `${Math.round(b.avg_lead_hours)} hours` : '–'} />
        <Row label="No-shows" detail={pct(b.noshow_rate)} />
        <Row label="Cancellations" detail={pct(b.cancel_rate)} />
        <Row label="Top sports" detail={b.top_sports?.map((s) => `${s.sport} ${pct(s.share)}`).join(' · ') || '–'} last />
      </Group>
    </Screen>
  );
}
