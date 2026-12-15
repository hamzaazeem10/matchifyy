import { router, useLocalSearchParams } from 'expo-router';
import { Alert, View } from 'react-native';
import { useNoShowRisk } from '@/api/ai';
import { messageOf } from '@/api/http';
import { useBooking, useCancelBooking, useCancellationPreview, useConfirmBooking, useMarkAttendance, useMarkPaid, useScorecard } from '@/api/queries';
import type { Booking, PaymentStatus } from '@/api/types';
import { useUser } from '@/auth/session';
import { ScorePanel } from '@/components/bookings/ScorePanel';
import { BookingTracker, CheckInCode, CheckInForm } from '@/components/bookings/CheckIn';
import { TransferSection } from '@/components/bookings/TransferSection';
import { BookingBadge } from '@/components/cards/cards';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { ErrorState, LoadingCards } from '@/components/ui/States';
import { Group, Notice, Row } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatDay, formatPKR, formatTimeRange } from '@/lib/format';
import { isAdmin, isPlayer, worksFacility } from '@/lib/roles';

const PAYMENT: Record<PaymentStatus, string> = { pending: 'Not paid yet', paid: 'Paid', failed: 'Payment failed', refunded: 'Refunded', void: 'Nothing to pay' };
const ATTENDANCE: Record<NonNullable<Booking['attendance']>, string> = { present: 'Turned up', absent: 'No-show', upcoming: 'Not started yet', not_marked: 'Not recorded' };
const open = (b: Booking) => b.status === 'pending' || b.status === 'confirmed';

/** Asks before something that can't be undone. */
function ask(title: string, message: string, action: string, run: () => void) {
  Alert.alert(title, message, [
    { text: 'Go back', style: 'cancel' },
    { text: action, style: 'destructive', onPress: run },
  ]);
}

/** The player's own booking: what the cancellation policy gives back, and the cancel button. */
function PlayerActions({ booking: b }: { booking: Booking }) {
  const toast = useToast();
  const preview = useCancellationPreview(b.id, open(b));
  const cancel = useCancelBooking();
  // Once checked in, the game is on: the API refuses a cancellation.
  if (!open(b) || b.checkIn?.state === 'verified') return null;
  const p = preview.data;
  if (!p) return preview.error ? <ErrorState error={preview.error} onRetry={() => void preview.refetch()} /> : null;
  if (!p.allowed) {
    return <Notice tone="info">{p.reason === 'started' ? 'This session has started, so it can’t be cancelled.' : 'Free cancellation has ended for this booking. Please contact the venue.'}</Notice>;
  }
  const paid = b.payment.status === 'paid';
  const back = paid ? (p.refundPercent === 100 ? `You get the full ${formatPKR(p.refundAmount)} back.` : `You get ${formatPKR(p.refundAmount)} (${p.refundPercent}%) back under the venue’s policy.`) : 'Nothing has been paid, so nothing is charged.';
  return (
    <View style={{ gap: 10 }}>
      <Notice tone={p.refundPercent === 100 ? 'info' : 'warning'}>
        {p.refundPercent === 100 ? 'You can cancel for free. ' : 'Cancelling now is a late cancellation. '}
        {back}
      </Notice>
      <Button
        label="Cancel booking"
        variant="secondary"
        loading={cancel.isPending}
        onPress={() =>
          ask('Cancel this booking?', back, 'Cancel booking', () =>
            cancel.mutate({ id: b.id }, { onSuccess: () => toast(paid && b.payment.method === 'wallet' ? `Cancelled. ${formatPKR(p.refundAmount)} is back in your wallet.` : 'Booking cancelled.'), onError: (e) => toast(messageOf(e), 'error') }),
          )
        }
      />
    </View>
  );
}

/** The owner or front-desk staff: confirm or decline a request, record payment and attendance, cancel. */
function VenueActions({ booking: b }: { booking: Booking }) {
  const toast = useToast();
  const confirm = useConfirmBooking();
  const markPaid = useMarkPaid();
  const attendance = useMarkAttendance();
  const cancel = useCancelBooking();
  const fail = (e: unknown) => toast(messageOf(e), 'error');
  // Cash only: a bank transfer is approved under Bank transfer, which also confirms the booking.
  const canCollect = open(b) && b.payment.status === 'pending' && b.payment.method === 'cash';
  const unpaidTransfer = b.payment.method === 'bank_transfer' && b.payment.status !== 'paid';
  const started = b.attendance === 'not_marked' || b.attendance === 'present' || b.attendance === 'absent';
  // A verified code already says they turned up; only an admin can change that.
  const canMark = (b.status === 'confirmed' || b.status === 'completed') && started && b.checkIn?.state !== 'verified';
  return (
    <View style={{ gap: 10 }}>
      {b.status === 'pending' && !unpaidTransfer && (
        <Button label="Confirm booking" loading={confirm.isPending} onPress={() => confirm.mutate(b.id, { onSuccess: () => toast('Confirmed. The player has been told.'), onError: fail })} />
      )}
      {canCollect && (
        <Button
          label="Cash received"
          variant="secondary"
          loading={markPaid.isPending}
          onPress={() => markPaid.mutate(b.id, { onSuccess: () => toast('Payment recorded.'), onError: fail })}
        />
      )}
      {canMark && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label="Turned up" variant={b.attendance === 'present' ? 'primary' : 'secondary'} size="md" loading={attendance.isPending && attendance.variables?.status === 'present'} onPress={() => attendance.mutate({ id: b.id, status: 'present' }, { onSuccess: () => toast('Marked as turned up.'), onError: fail })} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label="No-show"
              variant={b.attendance === 'absent' ? 'primary' : 'secondary'}
              size="md"
              loading={attendance.isPending && attendance.variables?.status === 'absent'}
              onPress={() => ask('Mark as a no-show?', 'This lowers the player’s reliability score. You can correct it for 7 days.', 'Mark no-show', () => attendance.mutate({ id: b.id, status: 'absent' }, { onSuccess: () => toast('Marked as a no-show.', 'info'), onError: fail }))}
            />
          </View>
        </View>
      )}
      {open(b) && (
        <Button
          label={b.status === 'pending' ? 'Decline request' : 'Cancel booking'}
          variant="secondary"
          loading={cancel.isPending}
          onPress={() =>
            ask(
              b.status === 'pending' ? 'Decline this request?' : 'Cancel this booking?',
              b.payment.status === 'paid' ? `${b.player_name} gets the full ${formatPKR(b.payment.amount)} back and is told.` : `${b.player_name} is told.`,
              b.status === 'pending' ? 'Decline' : 'Cancel booking',
              () => cancel.mutate({ id: b.id }, { onSuccess: () => toast(b.status === 'pending' ? 'Request declined.' : 'Booking cancelled.', 'info'), onError: fail }),
            )
          }
        />
      )}
    </View>
  );
}

/** Admins: correct attendance at any time, also after the venue's 7 days; the API records who changed it and when (8.2). */
function AdminActions({ booking: b }: { booking: Booking }) {
  const toast = useToast();
  const attendance = useMarkAttendance();
  const fail = (e: unknown) => toast(messageOf(e), 'error');
  const started = b.attendance === 'not_marked' || b.attendance === 'present' || b.attendance === 'absent';
  if (!(b.status === 'confirmed' || b.status === 'completed') || !started) return null;
  const set = (status: 'present' | 'absent') =>
    ask(
      status === 'present' ? 'Change to turned up?' : 'Change to no-show?',
      `This changes ${b.player_name}’s reliability score, and the change is recorded with your name.`,
      'Change',
      () => attendance.mutate({ id: b.id, status }, { onSuccess: () => toast('Attendance changed and recorded.'), onError: fail }),
    );
  return (
    <View style={{ gap: 10 }}>
      <Text variant="small" color="textMuted">
        Correct attendance if the venue recorded it wrongly. Admins can change it after the 7 days venues get.
      </Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button testID="admin-present" label="Turned up" variant={b.attendance === 'present' ? 'primary' : 'secondary'} size="md" disabled={b.attendance === 'present'} loading={attendance.isPending && attendance.variables?.status === 'present'} onPress={() => set('present')} />
        </View>
        <View style={{ flex: 1 }}>
          <Button testID="admin-absent" label="No-show" variant={b.attendance === 'absent' ? 'primary' : 'secondary'} size="md" disabled={b.attendance === 'absent'} loading={attendance.isPending && attendance.variables?.status === 'absent'} onPress={() => set('absent')} />
        </View>
      </View>
    </View>
  );
}

/** The venue: how likely the player is not to turn up, for upcoming sessions (14.3). Advice only; nothing changes on its own. */
function NoShowRisk({ booking: b }: { booking: Booking }) {
  const upcoming = open(b) && b.attendance === 'upcoming';
  const { data } = useNoShowRisk(b.id, upcoming);
  if (!upcoming || !data || data.level === 'Unknown') return null;
  const pct = data.probability !== null ? ` (${Math.round(data.probability * 100)}%)` : '';
  const text = `No-show risk: ${data.level}${pct}.${data.confirmed ? ' The player confirmed they’re coming.' : ''}${data.reasons.length ? ` ${data.reasons.join(' · ')}` : ''}`;
  return <Notice tone={data.level === 'High' ? 'warning' : 'info'}>{text}</Notice>;
}

/** The scorer and, once recorded, the final score. Hidden when there's neither (or on an older server). */
function ScoreSection({ booking }: { booking: Booking }) {
  const { data } = useScorecard(booking.id, booking.status !== 'cancelled');
  if (!data || (!data.scorer && !data.result)) return null;
  const r = data.result;
  const status = { requested: 'Asked, waiting for an answer', accepted: 'Keeping the score', declined: 'Declined' } as const;
  return (
    <Group title="Score">
      {r && (
        <Row
          label={`${r.teamA} ${r.scoreA} – ${r.scoreB} ${r.teamB}`}
          detail={`${r.scoreA === r.scoreB ? 'A draw' : `${r.scoreA > r.scoreB ? r.teamA : r.teamB} won`} · scored by ${r.recordedBy}${r.notes ? ` · ${r.notes}` : ''}`}
          last={!data.scorer}
        />
      )}
      {data.scorer && <Row label={`Scorer: ${data.scorer.name}`} detail={data.scorerStatus ? status[data.scorerStatus] : undefined} last />}
    </Group>
  );
}

export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useUser();
  const { data: b, error, refetch } = useBooking(id);
  if (!b) return <Screen>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={refetch}>
      <View style={{ gap: 8 }}>
        <Text variant="overline" color="textFaint">
          {b.reference}
        </Text>
        <Text variant="title">{b.facilityName}</Text>
        <BookingBadge status={b.status} />
      </View>
      {b.cancellationReason && <Notice tone="warning">{b.cancellationReason}</Notice>}
      {isPlayer(role) && b.checkIn && <CheckInCode checkIn={b.checkIn} />}
      {worksFacility(role) && b.checkIn && <CheckInForm booking={b} checkIn={b.checkIn} />}
      {b.lifecycle && <BookingTracker lifecycle={b.lifecycle} />}
      <Group title="Session">
        <Row label={formatDay(b.booking_date)} detail={formatTimeRange(b.start_time, b.end_time)} />
        <Row label={b.courtName} detail={b.sportName} last />
      </Group>
      {worksFacility(role) && (
        <Group title="Player">
          <Row label={b.player_name} detail={b.playerPhone || undefined} last={!b.attendance} />
          {b.attendance && <Row label="Attendance" detail={ATTENDANCE[b.attendance]} last />}
        </Group>
      )}
      {worksFacility(role) && <NoShowRisk booking={b} />}
      <Group title="Payment">
        <Row label={formatPKR(b.total_amount)} detail={`${PAYMENT[b.payment.status] ?? b.payment.status} · ${b.payment.method.replace(/_/g, ' ')}`} last />
      </Group>
      {b.status !== 'cancelled' && (isPlayer(role) || worksFacility(role)) ? (
        <ScorePanel
          bookingId={b.id}
          mode={isPlayer(role) ? 'booker' : 'venue'}
          canChooseScorer={b.status === 'pending' || b.status === 'confirmed'}
          started={b.status === 'completed' || (b.attendance !== undefined && b.attendance !== 'upcoming')}
        />
      ) : (
        <ScoreSection booking={b} />
      )}
      {b.payment.method === 'bank_transfer' && (isPlayer(role) || worksFacility(role)) && <TransferSection bookingId={b.id} viewer={isPlayer(role) ? 'player' : 'venue'} />}
      {isPlayer(role) && open(b) && (
        <Button label="Find players for this booking" variant="secondary" onPress={() => router.push(`/match/new?bookingId=${b.id}`)} testID="open-match" />
      )}
      {isPlayer(role) ? <PlayerActions booking={b} /> : worksFacility(role) ? <VenueActions booking={b} /> : isAdmin(role) ? <AdminActions booking={b} /> : null}
    </Screen>
  );
}
