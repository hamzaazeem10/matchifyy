import { Smartphone } from 'lucide-react-native';
import { Alert } from 'react-native';
import { messageOf } from '@/api/http';
import { useDevices, useRevokeDevice } from '@/api/queries';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';

export default function Devices() {
  const toast = useToast();
  const { data, error, refetch } = useDevices();
  const revoke = useRevokeDevice();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards height={70} />}</Screen>;

  const signOut = (id: string | 'others', name: string) =>
    Alert.alert(`Sign out ${name}?`, 'It will need the password to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => revoke.mutate(id, { onSuccess: () => toast('Signed out.'), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  const sorted = [...data].sort((a, b) => Number(b.current) - Number(a.current));
  return (
    <Screen onRefresh={refetch}>
      <Text color="textMuted">Every phone and browser signed in to your account. Don’t recognise one? Sign it out and change your password.</Text>
      <Group>
        {sorted.map((d, i) => (
          <Row
            key={d.id}
            icon={Smartphone}
            label={d.device}
            detail={`${d.location} · ${d.current ? 'Active now' : formatAgo(d.lastActiveAt)}`}
            right={d.current ? <Badge label="This phone" tone="success" /> : <Button label="Sign out" variant="ghost" size="md" style={{ paddingHorizontal: 8 }} onPress={() => signOut(d.id, d.device)} />}
            last={i === sorted.length - 1}
          />
        ))}
      </Group>
      {data.length > 1 && <Button label="Sign out all other devices" variant="danger" loading={revoke.isPending} onPress={() => signOut('others', 'all other devices')} />}
    </Screen>
  );
}
