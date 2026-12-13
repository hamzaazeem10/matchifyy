import { useState } from 'react';
import { Image, View } from 'react-native';
import { messageOf } from '@/api/http';
import { transferEventLabels, transferStatusLabels, useRecordBalance, useReviewTransfer, useSubmitTransfer, useTransfer, type TransferStatus, type TransferView } from '@/api/payments';
import { session } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { Badge, Group, Notice, Row, type Tone } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { API_URL } from '@/lib/config';
import { formatAgo, formatPKR } from '@/lib/format';
import { MAX_RECEIPT_BYTES, pickImage } from '@/lib/pickImage';

const TONE: Record<TransferStatus, Tone> = { awaiting_submission: 'warning', awaiting_review: 'info', rejected: 'danger', approved: 'brand', closed: 'neutral' };
const minutesLeft = (iso: string) => Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));

/** The venue's QR code or the player's receipt. The API serves them to signed-in people only, so the request carries the access token. */
function ProtectedImage({ bookingId, which, label }: { bookingId: string; which: 'qr' | 'receipt'; label: string }) {
  const [failed, setFailed] = useState(false);
  const token = session.accessToken();
  if (failed || !token) return <Text variant="small" color="textFaint">{which === 'qr' ? 'The QR code couldn’t be loaded. Use the account number above.' : 'The receipt couldn’t be loaded.'}</Text>;
  return (
    <Image
      accessibilityLabel={label}
      source={{ uri: `${API_URL}/bookings/${encodeURIComponent(bookingId)}/payment/${which}`, headers: { Authorization: `Bearer ${token}` } }}
      onError={() => setFailed(true)}
      style={{ width: which === 'qr' ? 200 : '100%', height: which === 'qr' ? 200 : 320, alignSelf: 'center', backgroundColor: '#fff', borderRadius: 12 }}
      resizeMode="contain"
    />
  );
}

function PlayerForm({ view }: { view: TransferView }) {
  const toast = useToast();
  const submit = useSubmitTransfer(view.bookingId);
  const [amount, setAmount] = useState(String(view.advanceDue));
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ amount?: string; reference?: string; receipt?: string }>({});
  const chooseReceipt = async () => {
    setErrors((e) => ({ ...e, receipt: undefined }));
    try {
      const picked = await pickImage(MAX_RECEIPT_BYTES);
      if (picked) setReceipt(picked);
    } catch (err) {
      setErrors((e) => ({ ...e, receipt: (err as Error).message }));
    }
  };
  const send = () => {
    const n = Number(amount);
    const next: { amount?: string; reference?: string } = {};
    if (!amount || !Number.isFinite(n) || n < view.advanceDue) next.amount = `Send at least ${formatPKR(view.advanceDue)}.`;
    else if (n > view.amount) next.amount = `That’s more than the booking costs (${formatPKR(view.amount)}).`;
    if (reference.trim().length < 4) next.reference = 'Enter the transaction reference from your bank app (at least 4 characters).';
    setErrors((e) => ({ ...next, receipt: e.receipt }));
    if (Object.keys(next).length) return;
    submit.mutate({ amount: n, reference: reference.trim(), ...(receipt ? { receiptImage: receipt } : {}) }, { onSuccess: () => toast('Sent. The venue will check its account.'), onError: (e) => toast(messageOf(e), 'error') });
  };
  return (
    <View style={{ gap: 12 }}>
      <Text variant="small" color="textMuted">
        After you’ve sent the money from your bank app, tell the venue what you sent. Your booking is confirmed once they see it in their account.
      </Text>
      <Input label="Amount sent (PKR)" keyboardType="number-pad" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} error={errors.amount} testID="transfer-amount" />
      <Input label="Transaction reference" value={reference} maxLength={100} autoCapitalize="characters" onChangeText={setReference} error={errors.reference} hint="The ID or reference your bank app shows." testID="transfer-reference" />
      <View style={{ gap: 6 }}>
        <Button
          label={receipt ? 'Receipt attached: choose another' : 'Attach receipt screenshot (optional)'}
          variant="secondary"
          size="md"
          onPress={() => void chooseReceipt()}
          testID="transfer-receipt"
        />
        {receipt && <Button label="Remove receipt" variant="ghost" size="md" onPress={() => setReceipt(null)} />}
        {errors.receipt ? (
          <Text variant="small" color="danger">
            {errors.receipt}
          </Text>
        ) : (
          <Text variant="small" color="textFaint">
            PNG, JPEG or WebP, up to 1 MB. The venue still checks its account.
          </Text>
        )}
      </View>
      <Button label="Send payment details" loading={submit.isPending} onPress={send} testID="transfer-send" />
    </View>
  );
}

function VenueReview({ view }: { view: TransferView }) {
  const toast = useToast();
  const review = useReviewTransfer(view.bookingId);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const fail = (e: unknown) => toast(messageOf(e), 'error');
  return (
    <View style={{ gap: 10 }}>
      <Notice tone="warning">Check that the money is in your bank account before approving. A screenshot alone isn’t proof of payment.</Notice>
      {rejecting ? (
        <>
          <Input label="Why couldn’t you verify it? The player sees this." value={note} maxLength={500} multiline onChangeText={setNote} error={error} testID="transfer-note" />
          <Button
            label="Reject payment"
            variant="secondary"
            loading={review.isPending}
            testID="transfer-reject"
            onPress={() => {
              if (note.trim().length < 5) return setError('Tell the player what’s wrong (at least 5 characters).');
              setError(undefined);
              review.mutate({ decision: 'reject', note: note.trim() }, { onSuccess: () => toast('Rejected. The player has been told why.', 'info'), onError: fail });
            }}
          />
          <Button label="Back" variant="ghost" onPress={() => setRejecting(false)} />
        </>
      ) : (
        <>
          <Button label="Money received: approve" loading={review.isPending} testID="transfer-approve" onPress={() => review.mutate({ decision: 'approve' }, { onSuccess: () => toast('Approved. The booking is confirmed.'), onError: fail })} />
          <Button label="Not received" variant="secondary" onPress={() => setRejecting(true)} testID="transfer-not-received" />
        </>
      )}
    </View>
  );
}

/**
 * A bank-transfer booking's payment. Players see where to send the money and a form to say what they sent; the venue
 * sees what the player says they sent and approves or rejects it. Both see the status and the history.
 */
export function TransferSection({ bookingId, viewer }: { bookingId: string; viewer: 'player' | 'venue' }) {
  const toast = useToast();
  const { data: view, error, refetch } = useTransfer(bookingId);
  const balance = useRecordBalance(bookingId);
  if (!view) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton height={120} />;
  const label = viewer === 'venue' && view.status === 'awaiting_review' ? 'Waiting for you to verify' : transferStatusLabels[view.status];
  const live = view.status !== 'approved' && view.status !== 'closed';
  return (
    <View style={{ gap: 12 }} testID="transfer-section">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">Bank transfer</Text>
        <Badge label={label} tone={TONE[view.status]} />
      </View>
      <Group>
        <Row label="Booking total" detail={formatPKR(view.amount)} />
        <Row label="Due up front" detail={formatPKR(view.advanceDue)} last={view.balanceDue === undefined} />
        {view.balanceDue !== undefined && <Row label="Balance at the venue" detail={view.balanceDue ? formatPKR(view.balanceDue) : 'Paid'} last />}
      </Group>

      {viewer === 'player' && view.payee && live && (
        <Group title="Send it to">
          <Row label={view.payee.accountTitle} detail={view.payee.bankName} />
          <View style={{ padding: 14, gap: 8 }}>
            <Text variant="strong" selectable>
              {view.payee.accountNumber}
            </Text>
            {!!view.payee.instructions && <Text variant="small" color="textMuted">{view.payee.instructions}</Text>}
            <Text variant="small" color="textMuted">Put {view.reference} in the transfer note.</Text>
            {view.hasQr && <ProtectedImage bookingId={bookingId} which="qr" label={`QR code to pay ${view.payee.accountTitle}`} />}
          </View>
        </Group>
      )}
      {viewer === 'player' && view.payeeChanged && live && <Notice tone="warning">The venue has changed its payment details since you booked. Check with the venue before sending money.</Notice>}
      {view.holdExpiresAt && live && (
        <Notice tone="warning">
          {viewer === 'player' ? 'Send your payment details' : 'The player must send their payment details'} within {minutesLeft(view.holdExpiresAt)} minutes, or the slot is released.
        </Notice>
      )}
      {view.status === 'rejected' && view.reviewNote && <Notice tone="danger">The venue couldn’t verify the last transfer: {view.reviewNote}</Notice>}
      {view.submission && (
        <Text variant="small" color="textMuted">
          {viewer === 'player' ? 'You sent' : 'The player says they sent'} {formatPKR(view.submission.amount)}, reference {view.submission.reference}, {formatAgo(view.submission.at)}.
        </Text>
      )}
      {view.submission?.hasReceipt && view.status !== 'rejected' && (
        <ProtectedImage bookingId={bookingId} which="receipt" label={viewer === 'venue' ? 'Receipt uploaded by the player' : 'Your receipt'} />
      )}

      {viewer === 'player' && view.canSubmit && <PlayerForm view={view} />}
      {viewer === 'venue' && view.canReview && <VenueReview view={view} />}
      {viewer === 'venue' && view.status === 'approved' && !!view.balanceDue && (
        <Button
          label={`Balance of ${formatPKR(view.balanceDue)} received`}
          variant="secondary"
          loading={balance.isPending}
          onPress={() => balance.mutate(undefined, { onSuccess: () => toast('Balance recorded.'), onError: (e) => toast(messageOf(e), 'error') })}
        />
      )}

      {view.history.length > 0 && (
        <Group title="History">
          {view.history.map((h, i) => (
            <Row
              key={i}
              label={transferEventLabels[h.event] ?? h.event}
              detail={[h.amount !== undefined ? formatPKR(h.amount) : '', h.note ?? '', formatAgo(h.at)].filter(Boolean).join(' · ')}
              last={i === view.history.length - 1}
            />
          ))}
        </Group>
      )}
    </View>
  );
}
