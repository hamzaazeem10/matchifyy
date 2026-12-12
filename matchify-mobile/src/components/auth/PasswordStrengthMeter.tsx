import { View } from 'react-native';
import { passwordStrength } from '@/auth/validation';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

export function PasswordStrengthMeter({ password }: { password: string }) {
  const { colors } = useTheme();
  if (!password) return null;
  const { score, label } = passwordStrength(password);
  const color = score >= 3 ? colors.pitch : score === 2 ? colors.warning : colors.danger;
  return (
    <View accessible accessibilityLabel={`Password strength: ${label}`} style={{ marginTop: 9, gap: 5 }}>
      <View style={{ flexDirection: 'row', gap: 5 }}>
        {[1, 2, 3, 4].map((step) => (
          <View key={step} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: step <= score ? color : colors.border }} />
        ))}
      </View>
      <Text variant="small" color="textFaint">
        {label}
        {score < 3 && ' · mix upper and lower case, numbers or symbols'}
      </Text>
    </View>
  );
}
