import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { matchService } from '@/services/matchService';
import { formatDateLabel, formatTimeRange } from '@/utils/formatters';
import { SKILL_LEVELS } from '@/types';
import type { EligibleBooking, MatchDetail, SkillLevel } from '@/types';

interface CreateMatchModalProps {
  initialBookingId?: string;
  onCreated: (match: MatchDetail) => void;
  onClose: () => void;
}

type Errors = Partial<Record<'bookingId' | 'title' | 'maxPlayers' | 'description', string>>;
type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; items: EligibleBooking[] };

const defaultTitle = (b: EligibleBooking['booking']) => `${Number(b.start_time.slice(0, 2)) < 12 ? 'Morning' : Number(b.start_time.slice(0, 2)) < 17 ? 'Afternoon' : 'Evening'} ${b.sportName} at ${b.facilityName}`;

/** Mounted only while open, so it always starts fresh. */
export function CreateMatchModal({ initialBookingId, onCreated, onClose }: CreateMatchModalProps) {
  const { user } = useAuth();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [bookingId, setBookingId] = useState(initialBookingId ?? '');
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [skill, setSkill] = useState<SkillLevel>('Intermediate');
  const [maxPlayers, setMaxPlayers] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    matchService
      .listEligibleBookings(user)
      .then((items) => {
        if (!active) return;
        setLoad({ status: 'ready', items });
        const initial = items.find((i) => i.booking.id === initialBookingId);
        if (initial) {
          setTitle(defaultTitle(initial.booking));
          setMaxPlayers(String(initial.maxCapacity));
        }
      })
      .catch(() => active && setLoad({ status: 'error' }));
    return () => {
      active = false;
    };
  }, [user, initialBookingId]);

  const items = load.status === 'ready' ? load.items : [];
  const selected = items.find((i) => i.booking.id === bookingId);

  function pickBooking(id: string) {
    setBookingId(id);
    setErrors((p) => ({ ...p, bookingId: undefined }));
    const item = items.find((i) => i.booking.id === id);
    if (item) {
      if (!titleEdited) setTitle(defaultTitle(item.booking));
      setMaxPlayers(String(item.maxCapacity));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const next: Errors = {};
    if (!selected) next.bookingId = 'Choose which booking this match is for.';
    if (title.trim().length < 3) next.title = 'Give the match a title (at least 3 characters).';
    const players = Number(maxPlayers);
    if (!maxPlayers.trim()) next.maxPlayers = 'Enter how many players in total.';
    else if (!Number.isInteger(players) || players < 2) next.maxPlayers = 'A match needs at least 2 players.';
    else if (selected && players > selected.maxCapacity) next.maxPlayers = `This court holds at most ${selected.maxCapacity} players.`;
    if (description.length > 300) next.description = 'Keep it under 300 characters.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      onCreated(await matchService.create(user, { bookingId, title, skillLevel: skill, maxPlayers: players, description }));
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Create a match"
      description="Open one of your bookings to other players."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="create-match-form" disabled={saving || items.length === 0}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Creating…
              </>
            ) : (
              'Create match'
            )}
          </Button>
        </>
      }
    >
      {load.status === 'loading' ? (
        <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Loading your bookings">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : load.status === 'error' ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          We couldn’t load your bookings. Close this and try again.
        </p>
      ) : items.length === 0 ? (
        <div className="py-4 text-center">
          <p className="text-sm text-text">No bookings to host a match on</p>
          <p className="mt-1 text-xs text-text-muted">A match is played on a court you’ve booked. Book a court first, then come back.</p>
          <Link to="/discover" className="mt-4 inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
            Find a court
          </Link>
        </div>
      ) : (
        <form id="create-match-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Select label="Booking" required value={bookingId} onChange={(e) => pickBooking(e.target.value)} error={errors.bookingId}>
            <option value="">Select a booking</option>
            {items.map(({ booking: b }) => (
              <option key={b.id} value={b.id}>
                {b.sportName} at {b.facilityName} · {formatDateLabel(b.booking_date)}, {formatTimeRange(b.start_time, b.end_time)}
              </option>
            ))}
          </Select>
          <Input label="Title" value={title} onChange={(e) => { setTitle(e.target.value); setTitleEdited(true); setErrors((p) => ({ ...p, title: undefined })); }} error={errors.title} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select label="Skill level" value={skill} onChange={(e) => setSkill(e.target.value as SkillLevel)}>
              {SKILL_LEVELS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Input
              label="Total players"
              type="number"
              inputMode="numeric"
              min={2}
              max={selected?.maxCapacity}
              value={maxPlayers}
              onChange={(e) => { setMaxPlayers(e.target.value); setErrors((p) => ({ ...p, maxPlayers: undefined })); }}
              hint={selected ? `Including you. This court holds up to ${selected.maxCapacity}.` : 'Including you.'}
              error={errors.maxPlayers}
            />
          </div>
          <Textarea label="About the game (optional)" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What to bring, how you’ll play, anything players should know." error={errors.description} />
          {serverError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {serverError}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
