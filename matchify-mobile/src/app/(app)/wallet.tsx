import { PiggyBank } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import { usePayout, useTopUp, useWallet } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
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
import { AskAssistant } from '@/components/ai/AskAssistant';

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

const MIN = 100;
const MAX = 50_000;

/** What is wrong with the amount, in the API's own limits; undefined when it can be withdrawn. */
function payoutProblem(typed: string, balance: number): string | undefined {
  if (!/^\d{1,9}$/.test(typed.trim())) return 'Enter an amount in whole rupees.';
  const amount = Number(typed);
  if (amount < MIN) return `The smallest amount is ${formatPKR(MIN)}.`;
  if (amount > MAX) return `The largest amount at once is ${formatPKR(MAX)}.`;
  return amount > balance ? `Your balance is ${formatPKR(balance)}.` : undefined;
}

/** Owners: take earnings out. Simulated like the top-up, and it says so. */
function Payout({ balance }: { balance: number }) {
  const toast = useToast();
  const payout = usePayout();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  // Kept until a withdrawal goes through or the amount changes, so a retry after a lost answer never pays out twice.
  const [key, setKey] = useState(uuid);
  const submit = () => {
    const wrong = payoutProblem(typed, balance);
    setProblem(wrong);
    if (wrong) return;
    const amount = Number(typed);
    Alert.alert(`Withdraw ${formatPKR(amount)}?`, 'This is test money for the demo. Nothing is sent to a bank.', [
      { text: 'Go back', style: 'cancel' },
      {
        text: 'Withdraw',
        onPress: () =>
          payout.mutate(
            { amount, key },
            {
              onSuccess: () => {
                setTyped('');
                setKey(uuid());
                toast(`${formatPKR(amount)} withdrawn.`);
              },
              onError: (e) => setProblem(messageOf(e)),
            },
          ),
      },
    ]);
  };
  return (
    <Group title="Withdraw (demo)">
      <View style={{ padding: 14, gap: 12 }}>
        <Input
          label="Amount in PKR"
          value={typed}
          onChangeText={(v) => {
            setTyped(v);
            setKey(uuid());
            setProblem(undefined);
          }}
          keyboardType="number-pad"
          maxLength={6}
          error={problem}
          hint={`From ${formatPKR(MIN)} to ${formatPKR(MAX)} at once`}
          editable={!payout.isPending}
          testID="payout-amount"
        />
        <Button label="Withdraw" loading={payout.isPending} disabled={!typed.trim()} onPress={submit} testID="payout" />
        <Text variant="small" color="textFaint">
          This is test money for the demo. Nothing is sent to a bank.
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
      <AskAssistant
        question={role === 'ground_owner' ? 'When do wallet payments reach me, and how do withdrawals work?' : 'How do wallet top-ups and refunds work?'}
        label="Questions about your wallet? Ask the assistant"
      />
      {isPlayer(role) && data.demoMoney && <TopUp />}
      {isPlayer(role) && data.demoMoney === false && <Notice tone="info">To add money, use the website’s Wallet page. You can also pay at the venue or by bank transfer.</Notice>}
      {role === 'ground_owner' && data.demoMoney && <Payout balance={data.balance} />}
      {role === 'ground_owner' && data.demoMoney === false && <Notice tone="info">Withdrawals aren’t available yet: no payment provider is connected.</Notice>}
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
