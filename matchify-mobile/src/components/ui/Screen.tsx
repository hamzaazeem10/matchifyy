import { useIsFocused } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

/** Page title as on the website: a short kit-orange bar, then a big condensed headline. */
export function PageTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors.brand, marginBottom: 8 }} />
        <Text variant="title">{title}</Text>
        {subtitle && <Text color="textMuted">{subtitle}</Text>}
      </View>
      {right}
    </View>
  );
}

/** Pull to refresh that spins for the person's own pull only, not for every background refetch. */
export function usePullRefresh(refetch: () => Promise<unknown>) {
  const { colors } = useTheme();
  const [pulling, setPulling] = useState(false);
  const focused = useIsFocused();
  return (
    <RefreshControl
      refreshing={pulling && focused}
      onRefresh={() => {
        setPulling(true);
        void refetch().finally(() => setPulling(false));
      }}
      colors={[colors.brand]}
      tintColor={colors.brand}
      progressBackgroundColor={colors.surface}
    />
  );
}

interface ScreenProps {
  children: ReactNode;
  /** Tab screens have no header above them, so they start below the status bar. */
  top?: boolean;
  onRefresh?: () => Promise<unknown>;
}

/** A scrolling page whose fields stay visible above the keyboard. */
export function Screen({ children, top, onRefresh }: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const refresh = usePullRefresh(onRefresh ?? (async () => undefined));
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.ink }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? refresh : undefined}
        contentContainerStyle={{ padding: 18, paddingTop: top ? insets.top + 16 : 18, paddingBottom: (top ? 0 : insets.bottom) + 28, gap: 18 }}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
