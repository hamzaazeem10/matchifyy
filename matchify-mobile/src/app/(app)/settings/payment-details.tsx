import { router } from 'expo-router';
import { Alert, Image, View } from 'react-native';
import { useState } from 'react';
import { messageOf } from '@/api/http';
import { accountNumberProblem, usePaymentAccount, useRemovePaymentAccount, useSavePaymentAccount, type PaymentAccount } from '@/api/payments';
import { session, useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { API_URL } from '@/lib/config';
import { MAX_QR_BYTES, pickImage } from '@/lib/pickImage';
import { ownsVenues } from '@/lib/roles';

/** The common choices; any other share set on the website is shown too. */
const ADVANCE = [100, 75, 50, 25, 10];

function PaymentForm({ account }: { account: PaymentAccount | null }) {
  const toast = useToast();
  const save = useSavePaymentAccount();
  const remove = useRemovePaymentAccount();
  const [title, setTitle] = useState(account?.accountTitle ?? '');
  const [bank, setBank] = useState(account?.bankName ?? '');
  const [number, setNumber] = useState(account?.accountNumber ?? '');
  const [instructions, setInstructions] = useState(account?.instructions ?? '');
  const [advance, setAdvance] = useState<number>(account?.advancePercent ?? 100);
  const [errors, setErrors] = useState<{ title?: string; bank?: string; number?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  // undefined: keep the current QR code; null: remove it; a data URL: replace it.
  const [qr, setQr] = useState<string | null | undefined>(undefined);
  const [qrError, setQrError] = useState<string>();
  const showsQr = qr !== undefined ? qr !== null : !!account?.hasQr;
  const token = session.accessToken();
  const chooseQr = async () => {
    setQrError(undefined);
    try {
      const picked = await pickImage(MAX_QR_BYTES);
      if (picked) setQr(picked);
    } catch (err) {
      setQrError((err as Error).message);
    }
  };

  const submit = () => {
    const next: typeof errors = {};
    if (title.trim().length < 2) next.title = 'Enter the account title.';
    if (bank.trim().length < 2) next.bank = 'Enter the bank name.';
    next.number = accountNumberProblem(number);
    if (!next.number) delete next.number;
    setErrors(next);
    setProblem(null);
    if (Object.keys(next).length) return;
    save.mutate(
      { accountTitle: title.trim(), bankName: bank.trim(), accountNumber: number.trim(), instructions: instructions.trim(), advancePercent: advance, ...(qr !== undefined ? { qrImage: qr } : {}) },
      {
        onSuccess: () => {
          toast('Payment details saved. Players booking by bank transfer now see them.');
          router.back();
        },
        onError: (e) => setProblem(messageOf(e)),
      },
    );
  };

  return (
    <>
      <Text color="textMuted">Where players send money when they book your courts by bank transfer. Players pay you directly; Matchify never handles the money.</Text>
      <Input label="Account title" value={title} maxLength={100} onChangeText={setTitle} error={errors.title} testID="pay-title" />
      <Input label="Bank name" value={bank} maxLength={100} onChangeText={setBank} error={errors.bank} testID="pay-bank" />
      <Input label="Account number or IBAN" value={number} maxLength={40} autoCapitalize="characters" onChangeText={setNumber} error={errors.number} testID="pay-number" />
      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          Due up front
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(ADVANCE.includes(advance) ? ADVANCE : [...ADVANCE, advance].sort((a, b) => b - a)).map((p) => (
            <Chip key={p} label={p === 100 ? 'The full amount' : `${p}%, rest at the venue`} selected={advance === p} onPress={() => setAdvance(p)} />
          ))}
        </View>
      </View>
      <Input label="Instructions for players (optional)" value={instructions} maxLength={500} multiline onChangeText={setInstructions} hint="For example: put the booking reference in the transfer note." testID="pay-instructions" />
      <View style={{ gap: 8 }}>
        <Text variant="smallStrong" color="textMuted">
          QR code (optional)
        </Text>
        {showsQr &&
          (qr ? (
            <Image accessibilityLabel="Your payment QR code" source={{ uri: qr }} style={{ width: 160, height: 160, backgroundColor: '#fff', borderRadius: 12 }} resizeMode="contain" />
          ) : token ? (
            <Image accessibilityLabel="Your payment QR code" source={{ uri: `${API_URL}/owners/me/payment-account/qr`, headers: { Authorization: `Bearer ${token}` } }} style={{ width: 160, height: 160, backgroundColor: '#fff', borderRadius: 12 }} resizeMode="contain" />
          ) : null)}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button label={showsQr ? 'Change QR code' : 'Add QR code'} variant="secondary" size="md" onPress={() => void chooseQr()} testID="pay-qr" />
          </View>
          {showsQr && (
            <View style={{ flex: 1 }}>
              <Button label="Remove QR code" variant="ghost" size="md" onPress={() => setQr(null)} testID="pay-qr-remove" />
            </View>
          )}
        </View>
        {qrError ? (
          <Text variant="small" color="danger">
            {qrError}
          </Text>
        ) : (
          <Text variant="small" color="textFaint">
            PNG, JPEG or WebP, up to 512 KB. Changes are saved with the button below.
          </Text>
        )}
      </View>
      <Notice tone="info">Bookings already made keep the details they were shown.</Notice>
      {problem && <Notice>{problem}</Notice>}
      <Button label="Save payment details" loading={save.isPending} onPress={submit} testID="pay-save" />
      {account && (
        <Button
          label="Remove payment details"
          variant="secondary"
          loading={remove.isPending}
          onPress={() =>
            Alert.alert('Remove your payment details?', 'Players won’t be able to book your courts by bank transfer until you add them again.', [
              { text: 'Keep them', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(undefined, { onSuccess: () => toast('Payment details removed.', 'info'), onError: (e) => setProblem(messageOf(e)) }) },
            ])
          }
        />
      )}
    </>
  );
}

/** Venue owners: the bank account players pay into, and how much is due up front. */
export default function PaymentDetails() {
  const { role } = useUser();
  const { data, error, refetch } = usePaymentAccount();
  if (!ownsVenues(role)) {
    return (
      <Screen>
        <Notice tone="info">Only venue owners set payment details.</Notice>
      </Screen>
    );
  }
  return <Screen>{data === undefined ? error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards count={2} /> : <PaymentForm key={data?.updatedAt ?? 'new'} account={data ?? null} />}</Screen>;
}
