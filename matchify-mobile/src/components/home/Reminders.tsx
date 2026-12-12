import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { auth } from '@/auth/actions';
import { session, useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { usePush } from '@/push/PushProvider';

/** Until the email is confirmed: says so and sends a new link. */
export function VerifyEmailReminder() {
  const user = useUser();
  const toast = useToast();
  const [sending, setSending] = useState(false);
  if (user.email_verified !== false) return null;

  async function resend() {
    setSending(true);
    try {
      const result = await auth.resendVerification();
      if (result.alreadyVerified) session.updateUser({ email_verified: true });
      toast(result.message);
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setSending(false);
    }
  }
  return (
    <Notice tone="warning" action={<Button label="Send a new link" variant="secondary" size="md" loading={sending} onPress={() => void resend()} style={{ alignSelf: 'flex-start' }} />}>
      Please confirm {user.email}. We sent you a link when you signed up.
    </Notice>
  );
}

/** Asks in our own words before Android's permission question, which can only be asked twice. */
export function PushPrompt() {
  const { status, enable, postpone } = usePush();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (status !== 'ask') return null;
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ gap: 3 }}>
        <Text variant="heading">Never miss kick-off</Text>
        <Text color="textMuted">Get a notification when a booking is confirmed, someone joins your match or plans change.</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Button
          label="Turn on"
          size="md"
          loading={busy}
          onPress={() => {
            setBusy(true);
            void enable()
              .then((result) => {
                if (result === 'on') toast('Notifications are on.');
                if (result === 'failed') toast('Couldn’t turn notifications on. We’ll try again next time you open the app.', 'error');
              })
              .finally(() => setBusy(false));
          }}
        />
        <Button label="Not now" size="md" variant="ghost" onPress={() => void postpone()} />
      </View>
    </Card>
  );
}
