import { CircleCheck, Info, TriangleAlert } from 'lucide-react-native';
import { createContext, use, useCallback, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Pressable } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { Text } from './Text';

type ToastTone = 'success' | 'error' | 'info';
type Show = (message: string, tone?: ToastTone) => void;
const ToastContext = createContext<Show>(() => undefined);
export const useToast = () => use(ToastContext);

export function ToastProvider({ children }: PropsWithChildren) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ id: number; message: string; tone: ToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hide = useCallback(() => setToast(null), []);

  const show = useCallback<Show>(
    (message, tone = 'success') => {
      if (timer.current) clearTimeout(timer.current);
      setToast({ id: Date.now(), message, tone });
      AccessibilityInfo.announceForAccessibility(message);
      timer.current = setTimeout(hide, tone === 'error' ? 6000 : 4000);
    },
    [hide],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const Icon = toast?.tone === 'error' ? TriangleAlert : toast?.tone === 'info' ? Info : CircleCheck;
  return (
    <ToastContext value={show}>
      {children}
      {toast && (
        <Animated.View
          key={toast.id}
          entering={FadeInUp.duration(200).reduceMotion(ReduceMotion.System)}
          exiting={FadeOutUp.duration(150).reduceMotion(ReduceMotion.System)}
          style={{ position: 'absolute', top: insets.top + 10, left: 16, right: 16 }}
        >
          <Pressable
            accessibilityRole="alert"
            onPress={hide}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 11, padding: 14, borderRadius: radius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong, elevation: 6 }}
          >
            <Icon size={20} color={toast.tone === 'error' ? colors.danger : toast.tone === 'info' ? colors.info : colors.pitch} />
            <Text variant="small" style={{ flex: 1 }}>
              {toast.message}
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </ToastContext>
  );
}
