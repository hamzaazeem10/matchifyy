import { Check } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import type { InjuryRisk } from '@/api/ai';
import { Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Before booking: what this session does to the player's week (14.5). Critical asks them to say they still want to
 * book; they always can. Guidance only, never medical advice.
 */
export function InjuryAdvice({ risk, accepted, onAccept }: { risk: InjuryRisk; accepted: boolean; onAccept: (accepted: boolean) => void }) {
  const { colors } = useTheme();
  if (risk.level === 'Low') return null;
  const critical = risk.level === 'Critical';
  return (
    <Notice
      tone={risk.level === 'Moderate' ? 'info' : 'warning'}
      action={
        <View style={{ gap: 8 }}>
          <Text variant="small" color="textMuted">
            {risk.signals.length > 0 ? `${risk.signals.map((s) => s.text).join(', ')}. ` : ''}General guidance, not medical advice.
          </Text>
          {critical && (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel="I’ve read this and still want to book"
              accessibilityState={{ checked: accepted }}
              onPress={() => onAccept(!accepted)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
              testID="accept-risk"
            >
              <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: accepted ? colors.brand : colors.borderStrong, backgroundColor: accepted ? colors.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {accepted && <Check size={14} strokeWidth={3} color={colors.onBrand} />}
              </View>
              <Text variant="strong" style={{ flex: 1 }}>
                I’ve read this and still want to book
              </Text>
            </Pressable>
          )}
        </View>
      }
    >
      {`${risk.level} training load with this session. ${risk.advice ? `${risk.advice} ` : ''}This week: ${risk.week.sessions} sessions, ${risk.week.hours} hours.`}
    </Notice>
  );
}
