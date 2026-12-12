import { Eye, EyeOff } from 'lucide-react-native';
import { useState, type ReactNode, type Ref } from 'react';
import { Pressable, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius } from '@/theme/tokens';
import { Text } from './Text';

export interface InputProps extends Omit<TextInputProps, 'style' | 'ref'> {
  label: string;
  error?: string;
  hint?: string;
  /** Beside the label, e.g. "Forgot password?" */
  action?: ReactNode;
  /** Inside the field, after the text. */
  trailing?: ReactNode;
  ref?: Ref<TextInputInstance>;
}

export function Input({ label, error, hint, action, trailing, ref, onFocus, onBlur, editable = true, ...props }: InputProps) {
  const { colors, isDark } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <Text variant="smallStrong" color="textMuted">
          {label}
        </Text>
        {action}
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 50,
          borderRadius: radius.xl,
          borderWidth: 1.5,
          borderColor: error ? colors.danger : focused ? colors.brand : colors.border,
          backgroundColor: colors.surfaceRaised,
          opacity: editable ? 1 : 0.6,
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          // Read out with the field, so the problem isn't only a red line.
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.textFaint}
          selectionColor={colors.brand}
          cursorColor={colors.brand}
          keyboardAppearance={isDark ? 'dark' : 'light'}
          maxFontSizeMultiplier={1.6}
          editable={editable}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={{ flex: 1, paddingHorizontal: 15, paddingVertical: 12, fontFamily: font.body, fontSize: 16, color: colors.text }}
          {...props}
        />
        {trailing}
      </View>
      {(error || hint) && (
        <Text variant="small" color={error ? 'danger' : 'textFaint'} style={{ marginTop: 6 }} accessibilityLiveRegion={error ? 'polite' : 'none'}>
          {error ?? hint}
        </Text>
      )}
    </View>
  );
}

export function PasswordInput(props: InputProps) {
  const { colors } = useTheme();
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <Input
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      maxLength={200}
      {...props}
      secureTextEntry={!shown}
      trailing={
        <Pressable accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'} onPress={() => setShown((s) => !s)} hitSlop={6} style={{ padding: 13 }}>
          <Icon size={20} color={colors.textFaint} />
        </Pressable>
      }
    />
  );
}
