import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useSession } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { LogoMark } from '@/components/ui/Logo';
import { Text } from '@/components/ui/Text';

const KIT = '#f08a55';

/** The first thing a new user sees: the website's matchday photo and line. */
export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { ended } = useSession();
  // Someone whose session ended has seen this before; they want to sign in.
  if (ended) return <Redirect href="/login" />;
  return (
    <View style={{ flex: 1, backgroundColor: '#0b0d07' }}>
      <StatusBar style="light" />
      <Image source={require('@assets/images/sports/action.jpg')} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <LinearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#0b0d07" stopOpacity={0.55} />
            <Stop offset="0.35" stopColor="#0b0d07" stopOpacity={0.25} />
            <Stop offset="0.72" stopColor="#0b0d07" stopOpacity={0.9} />
            <Stop offset="1" stopColor="#0b0d07" stopOpacity={0.98} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#shade)" />
      </Svg>
      <View style={{ flex: 1, justifyContent: 'space-between', padding: 24, paddingTop: insets.top + 22, paddingBottom: insets.bottom + 24 }}>
        <View accessible accessibilityLabel="Matchify" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <LogoMark size={40} onDark />
          <Text variant="heading" style={{ color: '#fff', fontSize: 23, lineHeight: 30, letterSpacing: 0.8, textTransform: 'uppercase' }}>
            Matchify
          </Text>
        </View>
        <View style={{ gap: 14 }}>
          <Text variant="overline" style={{ color: KIT }}>
            Matchday, every day
          </Text>
          <Text variant="display" style={{ color: '#fff', fontSize: 50, lineHeight: 58 }}>
            Your court.{'\n'}Your crew.{'\n'}
            <Text variant="display" accessibilityRole="text" style={{ color: KIT, fontSize: 50, lineHeight: 58 }}>
              Your game.
            </Text>
          </Text>
          <Text style={{ color: '#d9dacd' }}>Book courts in Islamabad and Rawalpindi, find players and join matches.</Text>
          <View style={{ gap: 11, marginTop: 10 }}>
            <Button label="Create an account" onPress={() => router.push('/register')} />
            <Button label="Sign in" variant="secondary" onPress={() => router.push('/login')} />
          </View>
        </View>
      </View>
    </View>
  );
}
