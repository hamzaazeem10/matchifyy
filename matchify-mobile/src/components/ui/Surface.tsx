import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, type Colors } from '@/theme/tokens';
import { Text } from './Text';

/** A white (or near-black) panel; tappable when it has onPress. */
export function Card({ children, onPress, label, style }: { children: ReactNode; onPress?: () => void; label?: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const base: ViewStyle = { borderRadius: radius['2xl'], borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: 16 };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [base, pressed && { backgroundColor: colors.surfaceRaised, borderColor: colors.borderStrong }, style]}>
      {children}
    </Pressable>
  );
}

const tones = {
  brand: ['brandSoft', 'brand'],
  neutral: ['surfaceHover', 'textMuted'],
  success: ['surfaceHover', 'pitch'],
  warning: ['warningSoft', 'warning'],
  danger: ['dangerSoft', 'danger'],
  info: ['infoSoft', 'info'],
} satisfies Record<string, [keyof Colors, keyof Colors]>;
export type Tone = keyof typeof tones;

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { colors } = useTheme();
  const [bg, fg] = tones[tone];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: colors[bg], borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 3 }}>
      <Text variant="smallStrong" color={fg} style={{ fontSize: 12 }}>
        {label}
      </Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={4}
      style={{
        minHeight: 40,
        justifyContent: 'center',
        paddingHorizontal: 16,
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: selected ? colors.brand : colors.border,
        backgroundColor: selected ? colors.brand : colors.surface,
      }}
    >
      <Text variant="smallStrong" color={selected ? 'onBrand' : 'textMuted'}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A message in the page: form errors, "your session has ended", reminders. */
export function Notice({ tone = 'danger', children, action }: { tone?: 'danger' | 'warning' | 'info' | 'success'; children: ReactNode; action?: ReactNode }) {
  const { colors } = useTheme();
  const [bg, fg] = tones[tone];
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ backgroundColor: colors[bg], borderRadius: radius.xl, paddingHorizontal: 14, paddingVertical: 12, gap: 8 }}>
      <Text variant="small" color={tone === 'danger' ? 'danger' : 'text'} style={{ color: tone === 'danger' ? colors[fg] : colors.text }}>
        {children}
      </Text>
      {action}
    </View>
  );
}

export function Row({ icon: Icon, label, detail, onPress, danger, right, last }: { icon?: LucideIcon; label: string; detail?: string; onPress?: () => void; danger?: boolean; right?: ReactNode; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={onPress ? [label, detail].filter(Boolean).join(', ') : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 13,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.border,
        backgroundColor: pressed ? colors.surfaceRaised : 'transparent',
      })}
    >
      {Icon && <Icon size={20} color={danger ? colors.danger : colors.textMuted} />}
      <View style={{ flex: 1 }}>
        <Text variant="strong" color={danger ? 'danger' : 'text'}>
          {label}
        </Text>
        {detail && (
          <Text variant="small" color="textFaint">
            {detail}
          </Text>
        )}
      </View>
      {right ?? (onPress && !danger && <ChevronRight size={18} color={colors.textFaint} />)}
    </Pressable>
  );
}

/** A card holding Rows. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      {title && (
        <Text variant="overline" color="textFaint" style={{ paddingHorizontal: 4 }}>
          {title}
        </Text>
      )}
      <Card style={{ padding: 0, overflow: 'hidden' }}>{children}</Card>
    </View>
  );
}
