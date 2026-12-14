import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { advertProblems, MAX_ADVERT_DAYS, MAX_ADVERT_IMAGE_BYTES } from '@/services/advertService';
import type { AdvertErrors } from '@/services/advertService';
import { PICTURE_TYPES, preparePicture } from '@/utils/media';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { Advert, AdvertInput } from '@/types';

interface AdvertFormModalProps {
  /** The advert being edited, or undefined for a new one. */
  advert?: Advert;
  facilities: { id: string; name: string }[];
  /** Owners must pick a facility and wait for approval; an admin's post goes live on its dates. */
  isAdmin: boolean;
  onSubmit: (input: AdvertInput) => Promise<void>;
  onClose: () => void;
}

/** Mounted only while open. Shows the advert as players will see it, and asks before throwing away unsaved work. */
export function AdvertFormModal({ advert, facilities, isAdmin, onSubmit, onClose }: AdvertFormModalProps) {
  const today = todayISO();
  const [initial] = useState<AdvertInput>(() => ({
    title: advert?.title ?? '',
    body: advert?.body ?? '',
    facilityId: advert?.facilityId ?? (!isAdmin && facilities.length === 1 ? facilities[0].id : null),
    linkUrl: advert?.linkUrl ?? '',
    startsOn: advert?.startsOn ?? today,
    endsOn: advert?.endsOn ?? addDaysISO(today, 13),
  }));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<AdvertErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const picture = values.image === undefined ? advert?.imageUrl : (values.image ?? undefined);

  function change(patch: Partial<AdvertInput>) {
    setValues((v) => ({ ...v, ...patch }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) }));
    setServerError(null);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setImageError(null);
    setPreparing(true);
    try {
      change({ image: await preparePicture(file, { maxSide: 1200, maxBytes: MAX_ADVERT_IMAGE_BYTES }) });
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'That picture couldn’t be used. Try another one.');
    } finally {
      setPreparing(false);
      if (picker.current) picker.current.value = '';
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || preparing) return;
    const found = advertProblems(values, { needsFacility: !isAdmin, keepStart: advert?.startsOn });
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSaving(true);
    setServerError(null);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  const close = () => {
    if (saving) return;
    if (dirty) setDiscarding(true);
    else onClose();
  };

  return (
    <>
      <Modal
        open
        onClose={() => !discarding && close()}
        size="lg"
        title={advert ? 'Edit advert' : 'New advert'}
        description={isAdmin ? 'Players see it on the dates you choose.' : advert ? 'Changes go to an admin for approval before players see them.' : 'An admin checks it first, then players see it on the dates you choose.'}
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="advert-form" disabled={saving || preparing}>
              {saving ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Saving…
                </>
              ) : isAdmin ? (
                'Publish'
              ) : (
                'Send for approval'
              )}
            </Button>
          </>
        }
      >
        <form id="advert-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Input label="Title" required value={values.title} maxLength={80} onChange={(e) => change({ title: e.target.value })} placeholder="Student mornings: 20% off" error={errors.title} />
          <Textarea label="What’s on offer" required rows={3} value={values.body} maxLength={400} onChange={(e) => change({ body: e.target.value })} error={errors.body} hint={`${400 - values.body.length} characters left.`} />
          {!isAdmin && (
            <Select label="Facility" required value={values.facilityId ?? ''} onChange={(e) => change({ facilityId: e.target.value || null })} error={errors.facilityId}>
              <option value="">Choose a facility</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="First day" type="date" required min={advert && advert.startsOn < today ? advert.startsOn : today} value={values.startsOn} onChange={(e) => change({ startsOn: e.target.value })} error={errors.startsOn} />
            <Input label="Last day" type="date" required min={values.startsOn || today} value={values.endsOn} onChange={(e) => change({ endsOn: e.target.value })} error={errors.endsOn} hint={`Up to ${MAX_ADVERT_DAYS} days.`} />
          </div>
          <Input label="Link (optional)" type="url" inputMode="url" value={values.linkUrl ?? ''} maxLength={300} onChange={(e) => change({ linkUrl: e.target.value })} placeholder="https://" error={errors.linkUrl} hint="A page outside Matchify, such as your website. Players see which site it opens." />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={preparing} onClick={() => picker.current?.click()}>
                {preparing ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={14} aria-hidden="true" />}
                {preparing ? 'Preparing…' : picture ? 'Change picture' : 'Add a picture'}
              </Button>
              {picture && (
                <Button type="button" size="sm" variant="ghost" onClick={() => change({ image: null })}>
                  Remove picture
                </Button>
              )}
            </div>
            <input ref={picker} type="file" accept={PICTURE_TYPES.join(',')} aria-label="Choose a picture for the advert" className="sr-only" tabIndex={-1} onChange={(e) => void pick(e.target.files?.[0])} />
            {imageError && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {imageError}
              </p>
            )}
          </div>
          {serverError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {serverError}
            </p>
          )}
        </form>
        <section aria-label="Preview" className="mt-6 border-t border-border pt-5">
          <p className="mb-3 text-sm font-semibold text-text">How players will see it</p>
          <AdvertCard
            canOpenFacility={false}
            advert={{
              id: 'preview',
              title: values.title.trim() || 'Your title',
              body: values.body.trim() || 'What’s on offer shows here.',
              imageUrl: picture,
              facilityId: values.facilityId ?? undefined,
              facilityName: facilities.find((f) => f.id === values.facilityId)?.name,
              linkUrl: values.linkUrl && !advertProblems(values, { needsFacility: false }).linkUrl ? values.linkUrl : undefined,
            }}
          />
        </section>
      </Modal>
      <ConfirmDialog open={discarding} title="Discard this advert?" description="What you’ve written here won’t be saved." confirmLabel="Discard" cancelLabel="Keep editing" danger onClose={() => setDiscarding(false)} onConfirm={onClose} />
    </>
  );
}
