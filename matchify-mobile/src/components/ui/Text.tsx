import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { font, type Colors } from '@/theme/tokens';

const variants = {
  display: { fontFamily: font.display, fontSize: 40, lineHeight: 46, textTransform: 'uppercase' },
  title: { fontFamily: font.display, fontSize: 28, lineHeight: 36, textTransform: 'uppercase' },
  heading: { fontFamily: font.heading, fontSize: 19, lineHeight: 27 },
  stat: { fontFamily: font.heading, fontSize: 24, lineHeight: 32 },
  body: { fontFamily: font.body, fontSize: 15, lineHeight: 22 },
  strong: { fontFamily: font.semibold, fontSize: 15, lineHeight: 22 },
  small: { fontFamily: font.body, fontSize: 13, lineHeight: 18 },
  smallStrong: { fontFamily: font.semibold, fontSize: 13, lineHeight: 18 },
  overline: { fontFamily: font.bold, fontSize: 11, lineHeight: 15, letterSpacing: 1.2, textTransform: 'uppercase' },
} satisfies Record<string, TextStyle>;

export interface TextProps extends RNTextProps {
  variant?: keyof typeof variants;
  color?: keyof Colors;
  center?: boolean;
}

export function Text({ variant = 'body', color, center, style, ...props }: TextProps) {
  const { colors } = useTheme();
  const isTitle = variant === 'display' || variant === 'title' || variant === 'heading';
  return (
    <RNText
      accessibilityRole={isTitle ? 'header' : undefined}
      // Respects the phone's font size, up to the point where the layout would break.
      maxFontSizeMultiplier={isTitle || variant === 'stat' ? 1.3 : 1.6}
      {...props}
      style={[variants[variant], { color: colors[color ?? 'text'] }, center && { textAlign: 'center' }, style]}
    />
  );
}
