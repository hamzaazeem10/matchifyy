import { router } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Logo } from '@/components/ui/Logo';
import { PageTitle } from '@/components/ui/Screen';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

/** Sign-in, sign-up and password screens: the logo above a card, as on the website. */
export function AuthScreen({ title, subtitle, back, children, footer }: { title: string; subtitle?: string; back?: boolean; children: ReactNode; footer?: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.ink }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, padding: 18, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 24, gap: 22 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {back && (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))} style={{ padding: 8, marginLeft: -8 }}>
              <ArrowLeft size={24} color={colors.text} />
            </Pressable>
          )}
          <Logo size={38} tagline />
        </View>
        <View style={{ flex: 1, justifyContent: 'center', gap: 20 }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: radius['3xl'], borderWidth: 1, borderColor: colors.border, padding: 22, gap: 20 }}>
            <PageTitle title={title} subtitle={subtitle} />
            {children}
          </View>
          {footer}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
