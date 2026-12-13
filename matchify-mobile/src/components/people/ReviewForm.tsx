import { Star } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { messageOf } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

/** 1 to 5 stars and an optional comment (300 characters), the server's rules for venue and player reviews. */
export function ReviewForm({ title, onSubmit, onDone }: { title: string; onSubmit: (rating: number, comment: string) => Promise<unknown>; onDone: () => void }) {
  const { colors } = useTheme();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (rating < 1) return setError('Choose a rating from 1 to 5 stars.');
    if (comment.trim().length > 300) return setError('Keep your review under 300 characters.');
    setError(null);
    setBusy(true);
    try {
      await onSubmit(rating, comment.trim());
      onDone();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={{ gap: 12 }}>
      <Text variant="heading">{title}</Text>
      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} accessibilityRole="radio" accessibilityLabel={`${n} ${n === 1 ? 'star' : 'stars'}`} accessibilityState={{ checked: rating === n }} onPress={() => setRating(n)} hitSlop={6}>
            <Star size={32} color={colors.warning} fill={n <= rating ? colors.warning : 'transparent'} />
          </Pressable>
        ))}
      </View>
      <Input label="What was it like? (optional)" value={comment} onChangeText={setComment} multiline maxLength={300} />
      {error && <Notice>{error}</Notice>}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button label="Cancel" variant="secondary" size="md" onPress={onDone} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Post review" size="md" loading={busy} onPress={() => void send()} testID="post-review" />
        </View>
      </View>
    </Card>
  );
}
