import { Pressable, View } from 'react-native';
import { REGISTER_ROLES } from '@/auth/validation';
import { Text } from '@/components/ui/Text';
import { roleDescriptions, roleLabels } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

export type RegisterRole = (typeof REGISTER_ROLES)[number];

/** "I am a…": how a new account will use Matchify. */
export function RolePicker({ value, onChange }: { value: RegisterRole; onChange: (role: RegisterRole) => void }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="I am a" style={{ gap: 7 }}>
      <Text variant="smallStrong" color="textMuted">
        I am a…
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {REGISTER_ROLES.map((role) => {
          const selected = value === role;
          return (
            <Pressable
              key={role}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(role)}
              style={{
                flex: 1,
                minHeight: 58,
                padding: 8,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.xl,
                borderWidth: 1.5,
                borderColor: selected ? colors.brand : colors.border,
                backgroundColor: selected ? colors.brandSoft : colors.surfaceRaised,
              }}
            >
              <Text variant="smallStrong" center>
                {roleLabels[role]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text variant="small" color="textFaint">
        {roleDescriptions[value]}
      </Text>
    </View>
  );
}
