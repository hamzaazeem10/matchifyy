import { router } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * A contextual help prompt (proposal, chatbot: "contextual help prompts on booking and payment screens"): opens the
 * Assistant with a relevant question ready to send. Nothing else on the screen changes.
 */
export function AskAssistant({ question, label }: { question: string; label: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => router.push(`/assistant?q=${encodeURIComponent(question)}` as never)}
      style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}
      testID="ask-assistant"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <MessageCircle size={15} color={colors.brand} />
        <Text variant="smallStrong" color="brand">
          {label}
        </Text>
      </View>
    </Pressable>
  );
}
