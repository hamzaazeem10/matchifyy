import { PiggyBank } from 'lucide-react-native';
import { View } from 'react-native';
import { useWallet } from '@/api/queries';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Group, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatAgo, formatPKR } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

export default function WalletScreen() {
  const { colors } = useTheme();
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
