import { useState } from 'react';
import { Linking, Switch } from 'react-native';
import { messageOf } from '@/api/http';
import { usePreferences, useSavePreferences } from '@/api/queries';
import type { NotificationCategory } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { useToast } from '@/components/ui/Toast';
import { usePush } from '@/push/PushProvider';
import type { PushStatus } from '@/push/push';
import { useTheme } from '@/theme/ThemeProvider';

const CATEGORIES: { key: NotificationCategory; label: string; detail: string }[] = [
  { key: 'booking', label: 'Bookings', detail: 'Confirmed, cancelled, reminders' },
  { key: 'payment', label: 'Payments', detail: 'Payments, refunds, wallet' },
  { key: 'match', label: 'Matches', detail: 'Changes to matches you play in' },
  { key: 'join_request', label: 'Join requests', detail: 'Requests and answers' },
  { key: 'tournament', label: 'Tournaments', detail: 'Fixtures and results' },
  { key: 'suggestion', label: 'Suggestions', detail: 'Courts and matches you may like' },
];

const PUSH_DETAIL: Record<PushStatus, string> = {
  on: 'On',
  ask: 'Off',
  off: 'Off',
  blocked: 'Blocked in Android’s settings',
  missing: 'Not available in this version of the app',
  failed: 'Couldn’t connect. Switch on to try again.',
};

export default function NotificationSettings() {
  const { colors } = useTheme();
  const toast = useToast();
  const push = usePush();
  const [busy, setBusy] = useState(false);
  const { data, error, refetch } = usePreferences();
  const save = useSavePreferences();
  const track = { true: colors.brand, false: colors.borderStrong };

  async function togglePush(on: boolean) {
    setBusy(true);
    try {
      const status = await (on ? push.enable() : push.disable());
      if (on && status === 'failed') toast('Couldn’t turn notifications on. Please try again.', 'error');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={refetch}>
      <Group title="This phone">
        <Row
          label="Push notifications"
          detail={push.status ? PUSH_DETAIL[push.status] : 'Checking…'}
          last
          right={
            <Switch
              accessibilityLabel="Push notifications"
              value={push.status === 'on'}
              disabled={busy || !push.status || push.status === 'missing' || push.status === 'blocked'}
              onValueChange={(on) => void togglePush(on)}
              trackColor={track}
              thumbColor="#ffffff"
            />
          }
        />
      </Group>
      {push.status === 'blocked' && (
        <Notice tone="warning" action={<Button label="Open Android settings" variant="secondary" size="md" style={{ alignSelf: 'flex-start' }} onPress={() => void Linking.openSettings()} />}>
          Notifications for Matchify are blocked on this phone. Allow them in Android’s settings to turn them on.
        </Notice>
      )}
      {data ? (
        <Group title="What to notify me about">
          {CATEGORIES.map(({ key, label, detail }, i) => (
            <Row
              key={key}
              label={label}
              detail={detail}
              last={i === CATEGORIES.length - 1}
              right={
                <Switch
                  accessibilityLabel={label}
                  value={data.categories[key].inApp}
                  onValueChange={(inApp) =>
                    save.mutate({ ...data, categories: { ...data.categories, [key]: { ...data.categories[key], inApp } } }, { onError: (e) => toast(messageOf(e), 'error') })
                  }
                  trackColor={track}
                  thumbColor="#ffffff"
                />
              }
            />
          ))}
        </Group>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards height={60} />
      )}
      <Notice tone="info">These choices also apply on the website. Account and security messages are always shown.</Notice>
    </Screen>
  );
}
