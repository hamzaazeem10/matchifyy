import { PiggyBank } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { useTopUp, useWallet } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { uuid } from '@/lib/ids';
import { isPlayer } from '@/lib/roles';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Chip, Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo, formatPKR } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

const AMOUNTS = [1000, 2500, 5000, 10000];

/** Demo money only: no payment provider is connected to the app, so a top-up is simulated. */
function TopUp() {
  const toast = useToast();
  const topUp = useTopUp();
  const [amount, setAmount] = useState(AMOUNTS[1]!);
  return (
    <Group title="Add money (demo)">
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {AMOUNTS.map((a) => (
            <Chip key={a} label={formatPKR(a)} selected={amount === a} onPress={() => setAmount(a)} />
          ))}
        </View>
        <Button
          label={`Add ${formatPKR(amount)}`}
          loading={topUp.isPending}
          onPress={() => topUp.mutate({ amount, key: uuid() }, { onSuccess: () => toast(`${formatPKR(amount)} added to your wallet.`), onError: (e) => toast(messageOf(e), 'error') })}
        />
        <Text variant="small" color="textFaint">
          This is test money for the demo. No card or bank account is charged.
        </Text>
      </View>
    </Group>
  );
}

export default function WalletScreen() {
  const { colors } = useTheme();
  const { role } = useUser();
  const { data, error, refetch } = useWallet();
  if (!data) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <View style={{ backgroundColor: colors.pitchDeep, borderRadius: radius['3xl'], padding: 24, gap: 4 }}>
        <Text variant="overline" style={{ color: '#f08a55' }}>
          Balance
        </Text>
        <Text variant="display" style={{ color: '#fff' }} numberOfLines={1} adjustsFontSizeToFit>
          {formatPKR(data.balance)}
        </Text>
      </View>
      {isPlayer(role) && data.demoMoney && <TopUp />}
      {isPlayer(role) && data.demoMoney === false && <Notice tone="info">To add money, use the website’s Wallet page. You can also pay at the venue or by bank transfer.</Notice>}
      {data.recent.length ? (
        <Group title="Latest">
          {data.recent.map((t, i) => (
            <Row
              key={t.id}
              label={t.description || t.type.replace(/_/g, ' ')}
              detail={formatAgo(t.createdAt)}
              right={
                <Text variant="strong" color={t.amount < 0 ? 'text' : 'pitch'}>
                  {t.amount < 0 ? '−' : '+'}
                  {formatPKR(Math.abs(t.amount))}
                </Text>
              }
              last={i === data.recent.length - 1}
            />
          ))}
        </Group>
      ) : (
        <Card>
          <EmptyState icon={PiggyBank} title="No transactions yet" message="Payments, refunds and top-ups show up here." />
        </Card>
      )}
    </Screen>
  );
}
