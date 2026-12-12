import type { LucideIcon } from 'lucide-react-native';
import { CloudOff, TriangleAlert } from 'lucide-react-native';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { ApiError, messageOf } from '@/api/http';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

export function EmptyState({ icon: Icon, title, message, action }: { icon: LucideIcon; title: string; message: string; action?: { label: string; onPress: () => void } }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: 44, paddingHorizontal: 24, gap: 6 }}>
      <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
        <Icon size={26} color={colors.brand} />
      </View>
      <Text variant="heading" center>
        {title}
      </Text>
      <Text color="textMuted" center>
        {message}
      </Text>
      {action && <Button label={action.label} onPress={action.onPress} variant="secondary" size="md" style={{ marginTop: 14 }} />}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const offline = error instanceof ApiError && error.offline;
  return (
    <EmptyState
      icon={offline ? CloudOff : TriangleAlert}
      title={offline ? 'No connection' : 'That didn’t load'}
      message={messageOf(error)}
      action={onRetry && { label: 'Try again', onPress: onRetry }}
    />
  );
}

export function Skeleton({ height, style }: { height: number; style?: object }) {
  const { colors } = useTheme();
  const still = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!still) opacity.value = withRepeat(withTiming(0.45, { duration: 750 }), -1, true);
  }, [opacity, still]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[{ height, borderRadius: radius['2xl'], backgroundColor: colors.surfaceHover }, style, pulse]} />;
}

export function LoadingCards({ count = 3, height = 120 }: { count?: number; height?: number }) {
  return (
    <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={{ gap: 12 }}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} height={height} />
      ))}
    </View>
  );
}
