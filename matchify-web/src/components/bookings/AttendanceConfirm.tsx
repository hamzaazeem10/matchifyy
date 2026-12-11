import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/hooks/useToast';
import { aiService } from '@/services/aiService';

/**
 * "I'm coming": the player confirms an upcoming booking. It stops the "See you soon?" reminder and lets the venue know
 * if they were warned about this booking. Can't be undone here; cancelling the booking is the way to back out.
 */
export function AttendanceConfirm({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const [state, setState] = useState<'loading' | 'open' | 'busy' | 'confirmed'>('loading');

  useEffect(() => {
    let active = true;
    aiService
      .attendanceConfirmations([bookingId])
      .then((ids) => active && setState(ids.includes(bookingId) ? 'confirmed' : 'open'))
      .catch(() => active && setState('open'));
    return () => {
      active = false;
    };
  }, [bookingId]);

  if (state === 'loading') return null;
  if (state === 'confirmed') {
    return (
      <span className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-brand">
        <CheckCircle2 size={15} aria-hidden="true" /> You said you’re coming
      </span>
    );
  }
  return (
    <Button
      size="sm"
      disabled={state === 'busy'}
      onClick={async () => {
        setState('busy');
        try {
          await aiService.confirmAttendance(bookingId);
          setState('confirmed');
          toast({ title: 'Thanks, see you there', tone: 'success' });
        } catch (err) {
          setState('open');
          toast({ title: 'That didn’t work', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
        }
      }}
    >
      I’m coming
    </Button>
  );
}
