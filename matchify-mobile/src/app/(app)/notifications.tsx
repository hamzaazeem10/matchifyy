import { router, Stack, type Href } from 'expo-router';
import { Bell, CalendarCheck, Info, Sparkles, Trophy, UserPlus, Users, Wallet, type LucideIcon } from 'lucide-react-native';
import { FlatList, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMarkRead, useNotifications } from '@/api/queries';
import type { NotificationCategory } from '@/api/types';
import { useUser } from '@/auth/session';
import { usePullRefresh } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Text } from '@/components/ui/Text';
import { formatAgo } from '@/lib/format';
import { appPath } from '@/lib/links';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

const ICONS: Record<NotificationCategory, LucideIcon> = { booking: CalendarCheck, payment: Wallet, match: Users, tournament: Trophy, join_request: UserPlus, suggestion: Sparkles, system: Info };

export default function Notifications() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { role } = useUser();
  const { data, error, refetch } = useNotifications();
  const markRead = useMarkRead();
  const refresh = usePullRefresh(refetch);
  const hasUnread = data?.some((n) => !n.read);
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            hasUnread ? (
              <Pressable accessibilityRole="button" hitSlop={10} onPress={() => markRead.mutate('all')}>
                <Text variant="smallStrong" color="brand">
                  Mark all read
                </Text>
              </Pressable>
            ) : null,
        }}
      />
      <FlatList
        data={data ?? []}
        keyExtractor={(n) => n.id}
        refreshControl={refresh}
        contentContainerStyle={{ padding: 18, paddingBottom: insets.bottom + 24, gap: 10 }}
        ListEmptyComponent={
          data ? (
            <EmptyState icon={Bell} title="All caught up" message="News about your bookings, matches and payments shows up here." />
          ) : error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : (
            <LoadingCards height={84} />
          )
        }
        renderItem={({ item: n }) => {
          const Icon = ICONS[n.category] ?? Bell;
          const target = appPath(n.actionPath, role);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.message}`}
              onPress={() => {
                if (!n.read) markRead.mutate(n.id);
                if (target !== '/notifications') router.push(target as Href);
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                gap: 13,
                padding: 15,
                borderRadius: radius['2xl'],
                borderWidth: 1,
                borderColor: n.read ? colors.border : colors.brand,
                backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
              })}
            >
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: n.read ? colors.surfaceHover : colors.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon size={19} color={n.read ? colors.textMuted : colors.brand} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="strong">{n.title}</Text>
                <Text variant="small" color="textMuted">
                  {n.message}
                </Text>
                <Text variant="small" color="textFaint">
                  {formatAgo(n.createdAt)}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
    </>
  );
}
