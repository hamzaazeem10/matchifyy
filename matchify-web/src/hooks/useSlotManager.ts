import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '@/hooks/useToast';
import { bookingService } from '@/services/bookingService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { slotService } from '@/services/slotService';
import { formatDateLabel } from '@/utils/formatters';
import { addDaysISO, timeToMinutes, todayISO } from '@/utils/slotTime';
import type { BulkSlotFormValues, CourtWithDetails, FacilityWithDetails, Slot, SlotFormValues, SlotStatus } from '@/types';

export type SlotFormState = { mode: 'create'; initial: SlotFormValues } | { mode: 'edit'; slot: Slot } | null;

export function emptySlotForm(date: string, courtId = '', startTime = '', endTime = ''): SlotFormValues {
  return { courtId, date, startTime, endTime, price: '' };
}

/**
 * Everything a day-of-slots screen needs: courts and facilities, the selected date and filters,
 * that day's slots, and the create / edit / bulk / block / delete actions with their feedback.
 * Shared by the Slots list and the Schedule grid so both behave identically.
 */
export function useSlotManager() {
  const toast = useToast();
  const navigate = useNavigate();

  const [courts, setCourts] = useState<CourtWithDetails[]>([]);
  const [facilities, setFacilities] = useState<FacilityWithDetails[]>([]);
  const [baseStatus, setBaseStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [baseAttempt, setBaseAttempt] = useState(0);

  const [date, setDate] = useState(todayISO());
  const [searchParams] = useSearchParams();
  const [facilityId, setFacilityId] = useState(() => searchParams.get('facility') ?? 'all');
  const [courtId, setCourtId] = useState('all');
  const [sportId, setSportId] = useState('all');
  const [status, setStatus] = useState<SlotStatus | 'all'>('all');

  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [slotsError, setSlotsError] = useState(false);
  const [slotsAttempt, setSlotsAttempt] = useState(0);

  const [form, setForm] = useState<SlotFormState>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Slot | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([courtService.getAll(), groundService.getAll()])
      .then(([c, f]) => {
        if (!active) return;
        setCourts(c);
        setFacilities(f);
        setBaseStatus('ready');
      })
      .catch(() => active && setBaseStatus('error'));
    return () => {
      active = false;
    };
  }, [baseAttempt]);

  useEffect(() => {
    let active = true;
    slotService
      .getByDate(date)
      .then((result) => {
        if (!active) return;
        setSlots(result);
        setLoadedDate(date);
        setSlotsError(false);
      })
      .catch(() => active && setSlotsError(true));
    return () => {
      active = false;
    };
  }, [date, slotsAttempt]);

  const refresh = useCallback(async () => {
    setSlots(await slotService.getByDate(date));
  }, [date]);

  const retryBase = useCallback(() => {
    setBaseStatus('loading');
    setBaseAttempt((a) => a + 1);
  }, []);

  const retrySlots = useCallback(() => {
    setSlotsError(false);
    setSlotsAttempt((a) => a + 1);
  }, []);

  const facilitiesById = useMemo(() => Object.fromEntries(facilities.map((f) => [f.id, f])), [facilities]);
  const facilityNameFor = useCallback((id: string) => facilitiesById[id]?.name ?? 'Unknown facility', [facilitiesById]);

  // Courts that are under maintenance / inactive, or in a closed facility, aren't scheduled at all.
  const operatingCourts = useMemo(
    () => courts.filter((c) => c.status === 'active' && facilitiesById[c.ground_id]?.status === 'active'),
    [courts, facilitiesById]
  );
  const hiddenCourtCount = courts.length - operatingCourts.length;

  const visibleCourts = useMemo(
    () =>
      operatingCourts
        .filter((c) => (facilityId === 'all' ? true : c.ground_id === facilityId))
        .filter((c) => (courtId === 'all' ? true : c.id === courtId))
        .filter((c) => (sportId === 'all' ? true : c.sport_id === sportId))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [operatingCourts, facilityId, courtId, sportId]
  );

  const slotsByCourt = useMemo(() => {
    const map: Record<string, Slot[]> = {};
    slots.forEach((s) => {
      (map[s.court_id] ??= []).push(s);
    });
    return map;
  }, [slots]);

  const counts = useMemo(() => {
    const result = { available: 0, booked: 0, blocked: 0 };
    visibleCourts.forEach((c) => (slotsByCourt[c.id] ?? []).forEach((s) => result[s.status]++));
    return result;
  }, [visibleCourts, slotsByCourt]);

  const groups = visibleCourts
    .map((court) => ({
      court,
      slots: (slotsByCourt[court.id] ?? []).filter((s) => status === 'all' || s.status === status),
    }))
    // With a status filter on, hide courts that have nothing of that status so the filter is meaningful.
    .filter((g) => status === 'all' || g.slots.length > 0);

  const hasFilters = facilityId !== 'all' || courtId !== 'all' || sportId !== 'all' || status !== 'all';
  const loadingSlots = loadedDate !== date && !slotsError;

  function clearFilters() {
    setFacilityId('all');
    setCourtId('all');
    setSportId('all');
    setStatus('all');
  }

  const detailSlot = detailId ? (slots.find((s) => s.id === detailId) ?? null) : null;
  const detailCourt = detailSlot ? courts.find((c) => c.id === detailSlot.court_id) : undefined;

  async function perform(action: () => Promise<unknown>, successTitle: string, successDescription?: string) {
    try {
      await action();
      await refresh();
      toast({ title: successTitle, description: successDescription, tone: 'success' });
    } catch (err) {
      toast({
        title: 'That didn’t work',
        description: err instanceof Error ? err.message : 'Please try again.',
        tone: 'error',
      });
    }
  }

  async function viewBooking(slot: Slot) {
    try {
      const booking = await bookingService.getBySlotId(slot.id);
      navigate(`/bookings/${booking.id}`);
    } catch (err) {
      toast({ title: 'Couldn’t open the booking', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    }
  }

  async function handleFormSubmit(values: SlotFormValues) {
    if (form?.mode === 'edit') {
      await slotService.update(form.slot.id, values);
      await refresh();
      toast({ title: 'Slot updated', tone: 'success' });
    } else {
      await slotService.create(values);
      await refresh();
      toast({
        title: 'Slot created',
        description: values.date === date ? undefined : `Added for ${formatDateLabel(values.date)}.`,
        tone: 'success',
      });
    }
  }

  async function handleBulkSubmit(values: BulkSlotFormValues) {
    const result = await slotService.bulkGenerate(values);
    await refresh();
    const skippedNote = result.skipped > 0 ? `${result.skipped} skipped because they overlap existing slots.` : undefined;
    if (result.created === 0) {
      toast({ title: 'No new slots created', description: skippedNote ?? 'Nothing to add.', tone: 'warning' });
    } else {
      toast({
        title: `${result.created} ${result.created === 1 ? 'slot' : 'slots'} created`,
        description: skippedNote,
        tone: 'success',
      });
    }
    return result;
  }

  const bulkInitial: BulkSlotFormValues = {
    courtId: courtId !== 'all' ? courtId : '',
    startDate: date < todayISO() ? todayISO() : date,
    endDate: addDaysISO(date < todayISO() ? todayISO() : date, 6),
    startTime: '10:00',
    endTime: '22:00',
    durationMinutes: '60',
    price: '',
  };

  /** Opens the create form, optionally pre-filled with a court and time window. */
  function openCreate(forCourtId = courtId !== 'all' ? courtId : '', startTime = '', endTime = '') {
    const initial = emptySlotForm(date, forCourtId, startTime, endTime);
    const court = courts.find((c) => c.id === forCourtId);
    // Suggest the court's normal hourly rate, scaled to the slot's length when one is given.
    if (court) {
      const hours = startTime && endTime ? (timeToMinutes(endTime) - timeToMinutes(startTime)) / 60 : 1;
      initial.price = String(Math.round(court.base_price_per_hour * (hours > 0 ? hours : 1)));
    }
    setForm({ mode: 'create', initial });
  }

  return {
    // data
    courts,
    facilities,
    baseStatus,
    slots,
    slotsError,
    loadingSlots,
    operatingCourts,
    hiddenCourtCount,
    visibleCourts,
    groups,
    slotsByCourt,
    counts,
    facilityNameFor,
    // filters
    date,
    setDate,
    facilityId,
    setFacilityId,
    courtId,
    setCourtId,
    sportId,
    setSportId,
    status,
    setStatus,
    hasFilters,
    clearFilters,
    // retries
    retryBase,
    retrySlots,
    // dialogs and actions
    form,
    setForm,
    openCreate,
    bulkOpen,
    setBulkOpen,
    bulkInitial,
    detailSlot,
    detailCourt,
    setDetailId,
    deleteTarget,
    setDeleteTarget,
    perform,
    viewBooking,
    handleFormSubmit,
    handleBulkSubmit,
  };
}

export type SlotManager = ReturnType<typeof useSlotManager>;
