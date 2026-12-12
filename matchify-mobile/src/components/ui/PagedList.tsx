import type { UseInfiniteQueryResult, InfiniteData } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { usePullRefresh } from './Screen';
import { ErrorState, LoadingCards } from './States';

/** A tab with a header and a list that loads more as you scroll. */
export function PagedList<T extends { id: string }>({
  query,
  header,
  empty,
  renderItem,
}: {
  query: UseInfiniteQueryResult<InfiniteData<{ data: T[] }>>;
  header: ReactElement;
  empty: ReactElement;
  renderItem: (item: T) => ReactElement;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const refresh = usePullRefresh(query.refetch);
  // A new item can push one already shown onto the next page: list each once.
  const items = [...new Map(query.data?.pages.flatMap((p) => p.data).map((item) => [item.id, item])).values()];
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => renderItem(item)}
      ListHeaderComponent={<View style={{ marginBottom: 4 }}>{header}</View>}
      ListEmptyComponent={query.data ? empty : query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : <LoadingCards />}
      ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator color={colors.brand} style={{ padding: 14 }} /> : undefined}
      onEndReached={() => {
        if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
      }}
      onEndReachedThreshold={0.4}
      refreshControl={refresh}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ padding: 18, paddingTop: insets.top + 16, paddingBottom: 28, gap: 13 }}
      style={{ backgroundColor: colors.ink }}
    />
  );
}
