import { Image } from 'expo-image';
import { View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

const MARK = require('@assets/images/logo-mark.png');
// The emblem's charcoal half is drawn light in this copy, so it stays visible on dark backgrounds.
const MARK_ON_DARK = require('@assets/images/logo-mark-dark.png');

/** The Matchify emblem (master: docs/brand/matchify-emblem.png). `onDark` forces the dark-background copy, e.g. over a photo. */
export function LogoMark({ size = 34, onDark }: { size?: number; onDark?: boolean }) {
  const { isDark } = useTheme();
  return <Image source={onDark || isDark ? MARK_ON_DARK : MARK} style={{ width: size, height: size }} contentFit="contain" accessible={false} />;
}

export function Logo({ size = 34, tagline }: { size?: number; tagline?: boolean }) {
  return (
    <View accessible accessibilityLabel="Matchify" style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <LogoMark size={size} />
      <View>
        <Text variant="heading" accessibilityRole="text" style={{ fontSize: 21, lineHeight: 26, letterSpacing: 0.8, textTransform: 'uppercase' }}>
          Match
          <Text variant="heading" accessibilityRole="text" color="brand" style={{ fontSize: 21, lineHeight: 26, letterSpacing: 0.8, textTransform: 'uppercase' }}>
            ify
          </Text>
        </Text>
        {tagline && (
          <Text variant="overline" color="textFaint" style={{ fontSize: 9, lineHeight: 12, letterSpacing: 1.9 }}>
            Find · Play · Compete
          </Text>
        )}
      </View>
    </View>
  );
}
