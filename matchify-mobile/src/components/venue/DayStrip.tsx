import { Pressable, ScrollView } from 'react-native';
import { Text } from '@/components/ui/Text';
import { dayParts, formatDay, pkDate } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

/** The next `count` days in Pakistan, starting `from` days from today (negative looks back). */
export const nextDays = (count: number, from = 0) => Array.from({ length: count }, (_, i) => pkDate(from + i));

/** A row of days to pick one from. */
export function DayStrip({ days, date, onChange }: { days: string[]; date: string; onChange: (d: string) => void }) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
      {days.map((d) => {
        const selected = d === date;
        const { weekday, day } = dayParts(d);
        return (
          <Pressable
            key={d}
            accessibilityRole="button"
            accessibilityLabel={formatDay(d)}
            accessibilityState={{ selected }}
            onPress={() => onChange(d)}
            style={{ width: 56, paddingVertical: 9, alignItems: 'center', borderRadius: radius.xl, borderWidth: 1, borderColor: selected ? colors.brand : colors.border, backgroundColor: selected ? colors.brand : colors.surface }}
          >
            <Text variant="small" maxFontSizeMultiplier={1.2} color={selected ? 'onBrand' : 'textFaint'}>
              {weekday}
            </Text>
            <Text variant="heading" accessibilityRole="text" maxFontSizeMultiplier={1.2} color={selected ? 'onBrand' : 'text'}>
              {day}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
