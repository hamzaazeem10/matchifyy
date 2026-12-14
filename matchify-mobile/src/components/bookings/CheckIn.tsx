import { Check, ShieldCheck, X } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { messageOf } from '@/api/http';
import { useCheckIn } from '@/api/queries';
import type { Booking, BookingCheckIn, BookingLifecycle, LifecycleStep } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatPKR, formatStamp, formatTimeAt } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';

/* Booking tracking and check-in codes (docs/BOOKING_TRACKING_API.md). The API works out every stage; the app shows it as sent. */

type Item = Pick<LifecycleStep, 'label' | 'at'> & { key: string; state: LifecycleStep['state'] | 'ended' };

/** The steps reached, then how the booking ended if it left the usual path; otherwise all steps. */
function itemsOf({ steps, exception }: BookingLifecycle): Item[] {
  if (!exception) return steps;
  return [...steps.filter((s) => s.state === 'done' || s.state === 'current'), { key: 'exception', label: exception.label, at: exception.at, state: 'ended' }];
}

const STATE = { done: 'done', current: 'current step', upcoming: 'not yet', skipped: 'not recorded', ended: 'ended' } as const;

export function BookingTracker({ lifecycle }: { lifecycle: BookingLifecycle }) {
  const { colors } = useTheme();
  const items = itemsOf(lifecycle);
  return (
    <Card style={{ gap: 12 }}>
      <View>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          const reached = item.state === 'done' || item.state === 'current';
          const Icon = item.state === 'ended' ? X : item.state === 'done' ? Check : null;
          const edge = item.state === 'ended' ? colors.danger : reached ? colors.brand : colors.border;
          return (
            <View key={item.key} accessible accessibilityLabel={`${item.label}, ${STATE[item.state]}${item.at ? `, ${formatStamp(item.at)}` : ''}`} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <View
                  style={{
                    width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: edge, alignItems: 'center', justifyContent: 'center',
                    borderStyle: item.state === 'skipped' ? 'dashed' : 'solid', backgroundColor: item.state === 'done' || item.state === 'ended' ? edge : 'transparent',
                  }}
                >
                  {Icon && <Icon size={14} strokeWidth={3} color={colors.onBrand} />}
                  {item.state === 'current' && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand }} />}
                </View>
                {!last && <View style={{ flex: 1, width: 2, minHeight: 14, backgroundColor: item.state === 'done' ? colors.brand : colors.border }} />}
              </View>
              <View style={{ flex: 1, paddingTop: 2, paddingBottom: last ? 0 : 14 }}>
                <Text variant={item.state === 'current' || item.state === 'ended' ? 'strong' : 'body'} color={item.state === 'ended' ? 'danger' : reached ? 'text' : 'textFaint'}>
                  {item.label}
                </Text>
                {(item.at || item.state === 'skipped') && (
                  <Text variant="small" color="textMuted">
                    {item.at ? formatStamp(item.at) : 'Not recorded'}
                  </Text>
                )}
              </View>
            </View>
          );
        })}
      </View>
      <Text variant="small" color="textMuted" accessibilityLiveRegion="polite">
        {lifecycle.detail}
      </Text>
    </Card>
  );
}

const usedLine = (c: BookingCheckIn) => `Checked in${c.verifiedAt ? ` ${formatStamp(c.verifiedAt)}` : ''}${c.verifiedBy ? ` by ${c.verifiedBy}` : ''}.`;

/** The player's code, to show at the venue. Only the player who booked ever gets it from the API. */
export function CheckInCode({ checkIn: c }: { checkIn: BookingCheckIn }) {
  const { colors } = useTheme();
  if (c.state === 'awaiting_confirmation') return <Notice tone="info">Your check-in code appears here once the venue confirms the booking.</Notice>;
  if (!c.code) return null;
  const over = c.state === 'verified' || c.state === 'closed';
  return (
    <Card style={{ gap: 6, alignItems: 'center', borderColor: c.state === 'open' ? colors.brand : colors.border }}>
      <Text variant="overline" color="textFaint">
        Check-in code
      </Text>
      <Text
        selectable={!over}
        accessibilityLabel={`Check-in code ${c.code.split('').join(' ')}`}
        variant="title"
        color={over ? 'textFaint' : 'text'}
        style={{ fontFamily: 'monospace', fontSize: 30, lineHeight: 40, letterSpacing: 4, textDecorationLine: over ? 'line-through' : 'none' }}
      >
        {c.code}
      </Text>
      <Text variant="small" color="textMuted" style={{ textAlign: 'center' }}>
        {c.state === 'verified'
          ? `${usedLine(c)} A code works only once.`
          : c.state === 'closed'
            ? 'This code can no longer be used.'
            : c.state === 'open'
              ? 'Check-in is open. Show this code to the venue staff.'
              : `Check-in opens at ${formatTimeAt(c.opensAt)}, an hour before your session. Don’t share the code with anyone else.`}
      </Text>
    </Card>
  );
}

/** What someone typed as the API compares it: no spaces or dashes, O read as 0, I and L as 1. */
export const normaliseCode = (typed: string) => typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

/** The venue types the code the player shows. The API says exactly what is wrong with one that doesn't work. */
export function CheckInForm({ booking: b, checkIn: c }: { booking: Booking; checkIn: BookingCheckIn }) {
  const toast = useToast();
  const checkIn = useCheckIn();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string>();
  const unpaid = b.payment.status === 'pending' ? `Payment not received yet: collect ${formatPKR(b.payment.amount)}${b.payment.method === 'cash' ? ' in cash' : ', or check the transfer'}.` : null;

  if (c.state === 'verified') {
    return (
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <VerifiedIcon />
          <Text style={{ flex: 1 }}>{usedLine(c)}</Text>
        </View>
        {unpaid && <Notice tone="warning">{unpaid}</Notice>}
      </View>
    );
  }
  if (c.state !== 'open' && c.state !== 'not_open') return null;

  const locked = c.lockedUntil ? `Too many wrong codes. Try again after ${formatTimeAt(c.lockedUntil)}.` : undefined;
  const submit = () => {
    if (normaliseCode(code).length !== 8) return setProblem('A check-in code has 8 characters, like ABCD-2345.');
    setProblem(undefined);
    checkIn.mutate(
      { id: b.id, token: code.trim() },
      {
        onSuccess: () => {
          setCode('');
          toast(`${b.player_name} is checked in.`);
        },
        onError: (e) => setProblem(messageOf(e)),
      },
    );
  };
  return (
    <Card style={{ gap: 12 }}>
      <Input
        label="Player’s check-in code"
        value={code}
        onChangeText={(v) => {
          setCode(v.toUpperCase());
          setProblem(undefined);
        }}
        placeholder="ABCD-2345"
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={12}
        editable={!locked && !checkIn.isPending}
        error={locked ?? problem}
        hint={
          c.state === 'not_open'
            ? `Check-in opens at ${formatTimeAt(c.opensAt)}, an hour before the session.`
            : c.attemptsLeft !== undefined && c.attemptsLeft < 5
              ? `${c.attemptsLeft} tries left before a short lock.`
              : 'Ask the player to show the code on their booking.'
        }
        onSubmitEditing={submit}
        testID="check-in-code"
      />
      <Button label="Check in" size="md" loading={checkIn.isPending} disabled={!!locked || !code.trim()} onPress={submit} testID="check-in" />
      {unpaid && <Notice tone="warning">{unpaid}</Notice>}
    </Card>
  );
}

function VerifiedIcon() {
  const { colors } = useTheme();
  return <ShieldCheck size={18} color={colors.brand} />;
}
