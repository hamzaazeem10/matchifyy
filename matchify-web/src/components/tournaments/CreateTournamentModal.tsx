import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { todayISO } from '@/utils/slotTime';
import { sizesFor } from '@/types';
import type { CourtWithDetails, FacilityWithDetails, TournamentFormat, TournamentInput } from '@/types';

type Errors = Partial<Record<'facilityId' | 'sportId' | 'name' | 'startDate' | 'endDate', string>>;

interface CreateTournamentModalProps {
  onSubmit: (input: TournamentInput) => Promise<void>;
  onClose: () => void;
}

/** Mounted only while open. The sport list follows the facility, since a facility can only host sports it has courts for. */
export function CreateTournamentModal({ onSubmit, onClose }: CreateTournamentModalProps) {
  const [facilities, setFacilities] = useState<FacilityWithDetails[] | null>(null);
  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [sportId, setSportId] = useState('');
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [format, setFormat] = useState<TournamentFormat>('knockout');
  const [maxTeams, setMaxTeams] = useState('8');
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([groundService.getAll(), courtService.getAll()]).then(([g, c]) => {
      if (!active) return;
      setFacilities(g.filter((f) => f.status === 'active'));
      setCourts(c.filter((x) => x.status === 'active'));
    });
    return () => {
      active = false;
    };
  }, []);

  const sports = [...new Map(courts.filter((c) => c.ground_id === facilityId).map((c) => [c.sport.id, c.sport])).values()];
  const clear = (key: keyof Errors) => setErrors((p) => ({ ...p, [key]: undefined }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Errors = {};
    if (!facilityId) next.facilityId = 'Choose a facility.';
    if (!sportId) next.sportId = 'Choose a sport.';
    if (name.trim().length < 3) next.name = 'Give the tournament a name (at least 3 characters).';
    if (!startDate) next.startDate = 'Choose a start date.';
    else if (startDate < todayISO()) next.startDate = 'The start date can’t be in the past.';
    if (!endDate) next.endDate = 'Choose an end date.';
    else if (startDate && endDate < startDate) next.endDate = 'The end date must be on or after the start date.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      await onSubmit({ facilityId, sportId, name, format, startDate, endDate, maxTeams: Number(maxTeams) });
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Create a tournament"
      description="Hosted at one of your facilities. Team captains register their teams; you draw the fixtures and enter results."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="tournament-form" disabled={saving || !facilities}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Creating…
              </>
            ) : (
              'Create tournament'
            )}
          </Button>
        </>
      }
    >
      <form id="tournament-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Input label="Tournament name" required value={name} onChange={(e) => { setName(e.target.value); clear('name'); setServerError(null); }} placeholder="e.g. F-7 Futsal Cup" error={errors.name} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Facility" required value={facilityId} onChange={(e) => { setFacilityId(e.target.value); setSportId(''); clear('facilityId'); }} error={errors.facilityId} disabled={!facilities}>
            <option value="">{facilities ? 'Select a facility' : 'Loading…'}</option>
            {facilities?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          <Select label="Sport" required value={sportId} onChange={(e) => { setSportId(e.target.value); clear('sportId'); }} error={errors.sportId} disabled={!facilityId}>
            <option value="">{facilityId ? 'Select a sport' : 'Choose a facility first'}</option>
            {sports.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Select
            label="Format"
            value={format}
            onChange={(e) => {
              const next = e.target.value as TournamentFormat;
              setFormat(next);
              if (!sizesFor(next).includes(Number(maxTeams))) setMaxTeams(String(sizesFor(next)[1] ?? sizesFor(next)[0]));
            }}
          >
            <option value="knockout">Knockout: winners move on to a final</option>
            <option value="league">League: everyone plays everyone, top of the table wins</option>
          </Select>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="Start date" type="date" required min={todayISO()} value={startDate} onChange={(e) => { setStartDate(e.target.value); clear('startDate'); }} error={errors.startDate} />
          <Input label="End date" type="date" required min={startDate || todayISO()} value={endDate} onChange={(e) => { setEndDate(e.target.value); clear('endDate'); }} error={errors.endDate} />
          <Select label="Max teams" value={maxTeams} onChange={(e) => setMaxTeams(e.target.value)}>
            {sizesFor(format).map((n) => (
              <option key={n} value={n}>
                {n} teams
              </option>
            ))}
          </Select>
        </div>
        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}
