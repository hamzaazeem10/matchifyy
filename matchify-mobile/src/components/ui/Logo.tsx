import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

/** The website's mark: a match ball in kit orange whose seams draw an "M", with the centre spot below it. */
export function LogoMark({ size = 34 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Circle cx={16} cy={16} r={15} fill={colors.brand} />
      <Path d="M3.4 10.5C7.5 12 9.2 15 9 20.5M28.6 10.5C24.5 12 22.8 15 23 20.5" fill="none" stroke={colors.onBrand} strokeWidth={1.3} strokeLinecap="round" opacity={0.45} />
      <Path d="M9.5 21.5V11l6.5 6.6L22.5 11v10.5" fill="none" stroke={colors.onBrand} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={16} cy={24.6} r={1.7} fill={colors.onBrand} />
    </Svg>
  );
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
