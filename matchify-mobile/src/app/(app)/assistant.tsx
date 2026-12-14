import { router, useLocalSearchParams } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { appRoute, LANGUAGE_OPTIONS, useAsk, useClearConversation, useConversation, useHandoff, useLanguagePref, type AssistantAction, type AssistantMessage } from '@/api/assistant';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { useTheme } from '@/theme/ThemeProvider';

const STARTERS = ['How do I book a court?', 'What is your refund policy?', 'Find a match for me'];
/** Urdu script: laid out right to left. Roman Urdu and English stay left to right. */
const urdu = (text: string) => /[؀-ۿ]/.test(text);

function Bubble({ m, onAction }: { m: AssistantMessage; onAction: (a: AssistantAction) => void }) {
  const { colors } = useTheme();
  const mine = m.sender === 'user';
  const actions = (m.actions ?? []).filter((a) => a.say || a.handoff || (a.path && appRoute(a.path)));
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '88%', gap: 8 }}>
      <View style={{ backgroundColor: mine ? colors.brand : colors.surfaceRaised, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, borderWidth: mine ? 0 : 1, borderColor: colors.border }}>
        <Text color={mine ? 'onBrand' : undefined} style={urdu(m.text) ? { writingDirection: 'rtl', textAlign: 'right' } : undefined}>
          {m.text}
        </Text>
      </View>
      {actions.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {actions.map((a, i) => (
            <Chip key={i} label={a.label} selected={false} onPress={() => onAction(a)} />
          ))}
        </View>
      )}
    </View>
  );
}

/** The chat assistant (chatbot module): answers about Matchify and the person's own bookings, in English or Urdu. */
export default function Assistant() {
  const toast = useToast();
  const { data, error, refetch } = useConversation();
  const ask = useAsk();
  const handoff = useHandoff();
  const clear = useClearConversation();
  // A help prompt elsewhere in the app (booking, wallet) opens this screen with a question ready to send (?q=...).
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [text, setText] = useState(typeof q === 'string' ? q.slice(0, 1000) : '');
  const [language, setLanguage] = useLanguagePref();

  const send = (message: string) => {
    const m = message.trim();
    if (!m || ask.isPending) return;
    setText('');
    ask.mutate({ message: m, conversationId: data?.conversationId ?? null, language }, { onError: (e) => { setText(m); toast(messageOf(e), 'error'); } });
  };
  const onAction = (a: AssistantAction) => {
    if (a.say) return send(a.say);
    if (a.path) {
      const to = appRoute(a.path);
      if (to) router.push(to as never);
      return;
    }
    if (a.handoff) {
      const conversationId = data?.conversationId;
      if (!conversationId) return;
      const h = a.handoff;
      handoff.mutate(
        { conversationId, category: h.category, details: h.details, escalate: h.escalate },
        { onSuccess: (t) => toast(`Ticket #${t.id} is with our support team. We’ll reply in your notifications.`), onError: (e) => toast(messageOf(e), 'error') },
      );
    }
  };

  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards count={2} height={60} />}</Screen>;
  return (
    <Screen>
      {data.messages.length === 0 ? (
        <Card style={{ gap: 12 }}>
          <EmptyState icon={MessageCircle} title="Ask Matchify" message="Bookings, payments, matches, teams and your account. English, اردو or Roman Urdu." />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {STARTERS.map((s) => (
              <Chip key={s} label={s} selected={false} onPress={() => send(s)} />
            ))}
          </View>
        </Card>
      ) : (
        <View style={{ gap: 12 }} testID="chat">
          {data.messages.map((m) => (
            <Bubble key={m.id} m={m} onAction={onAction} />
          ))}
        </View>
      )}
      {ask.isPending && (
        <Text variant="small" color="textFaint">
          Matchify is answering…
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <Text variant="small" color="textMuted">
          Reply in
        </Text>
        {LANGUAGE_OPTIONS.map((o) => (
          <Chip key={o.value} label={o.label} selected={language === o.value} onPress={() => setLanguage(o.value)} />
        ))}
      </View>
      <Input label="Your message" value={text} maxLength={1000} multiline onChangeText={setText} testID="chat-input" />
      <Button label="Send" loading={ask.isPending} disabled={!text.trim()} onPress={() => send(text)} testID="chat-send" />
      {data.messages.length > 0 && (
        <Button
          label="Clear conversation"
          variant="ghost"
          size="md"
          onPress={() =>
            Alert.alert('Clear this conversation?', 'It won’t be shown again. Support tickets keep their copy.', [
              { text: 'Keep it', style: 'cancel' },
              { text: 'Clear', style: 'destructive', onPress: () => clear.mutate(undefined, { onError: (e) => toast(messageOf(e), 'error') }) },
            ])
          }
        />
      )}
    </Screen>
  );
}
