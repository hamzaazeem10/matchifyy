import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import type { BracketMatch } from '@/types';

interface ScheduleModalProps {
  match: BracketMatch;
  roundName: string;
  /** The tournament's first and last day (YYYY-MM-DD): the game must be played between them. */
  startDate: string;
  endDate: string;
  onSubmit: (date: string, time: string) => Promise<void>;
  onClose: () => void;
}

/** The host sets or moves a game's date and time. Mounted only while open. */
export function ScheduleModal({ match, roundName, startDate, endDate, onSubmit, onClose }: ScheduleModalProps) {
  const [date, setDate] = useState(match.scheduledAt?.slice(0, 10) ?? startDate);
  const [time, setTime] = useState(match.scheduledAt?.slice(11, 16) ?? '18:00');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameA = match.a?.teamName ?? 'To be decided';
  const nameB = match.b?.teamName ?? 'To be decided';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return setError('Choose a date and a time.');
    if (date < startDate || date > endDate) return setError('Choose a day inside the tournament’s dates.');
    setSaving(true);
    setError(null);
    try {
      await onSubmit(date, time);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Set the game time"
      description={`${roundName}: ${nameA} v ${nameB}. Both captains are told when the teams are known.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="schedule-form" disabled={saving}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Saving…
              </>
            ) : (
              'Save time'
            )}
          </Button>
        </>
      }
    >
      <form id="schedule-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <Input label="Date" type="date" min={startDate} max={endDate} value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} />
          <Input label="Time" type="time" step={900} value={time} onChange={(e) => { setTime(e.target.value); setError(null); }} />
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
