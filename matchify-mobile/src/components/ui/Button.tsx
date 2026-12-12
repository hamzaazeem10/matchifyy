import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { Text } from './Text';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'lg';
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  testID?: string;
}

export function Button({ label, onPress, variant = 'primary', size = 'lg', icon: Icon, loading, disabled, style, testID }: ButtonProps) {
  const { colors } = useTheme();
  const look = {
    primary: { bg: colors.brand, pressed: colors.brandDim, fg: 'onBrand', border: 'transparent' },
    secondary: { bg: colors.surface, pressed: colors.surfaceHover, fg: 'text', border: colors.borderStrong },
    ghost: { bg: 'transparent', pressed: colors.surfaceHover, fg: 'brand', border: 'transparent' },
    danger: { bg: colors.dangerSoft, pressed: colors.dangerSoft, fg: 'danger', border: colors.danger },
  }[variant] as { bg: string; pressed: string; fg: 'onBrand' | 'text' | 'brand' | 'danger'; border: string };
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: size === 'lg' ? 50 : 44,
          paddingHorizontal: 22,
          paddingVertical: 8,
          borderRadius: radius.full,
          borderWidth: 1,
          borderColor: look.border,
          backgroundColor: pressed ? look.pressed : look.bg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          opacity: inactive ? 0.55 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={colors[look.fg]} /> : Icon && <Icon size={18} color={colors[look.fg]} />}
      <Text variant="strong" color={look.fg}>
        {label}
      </Text>
    </Pressable>
  );
}
