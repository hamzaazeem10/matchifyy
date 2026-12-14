import { useState } from 'react';
import { Crosshair, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PinPicker } from '@/components/map/LazyMaps';
import { AddressSearch } from '@/components/map/AddressSearch';
import { geoService, type GeoResult } from '@/services/geoService';
import type { FormEvent } from 'react';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Select } from '@/components/ui/Select';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { sportsCatalog, getSportsByIds } from '@/data/sportsData';
import { facilityStatusOptions } from '@/utils/facilityConstants';
import type { FacilityFormValues, Sport } from '@/types';
import { detailErrors, filledEquipment, LISTED_AMENITIES } from '@/utils/facilityDetails';
import { FacilityDetailFields } from './FacilityDetailFields';

type FormErrors = Partial<Record<keyof FacilityFormValues, string>>;

function validate(values: FacilityFormValues): FormErrors {
  const errors: FormErrors = {};

  if (!values.name.trim()) errors.name = 'Facility name is required.';
  else if (values.name.trim().length < 3) errors.name = 'Name must be at least 3 characters.';

  if (!values.address.trim()) errors.address = 'Address is required.';
  if (!values.city.trim()) errors.city = 'City is required.';

  if (!values.phone.trim()) errors.phone = 'Phone number is required.';

  if (!values.email.trim()) {
    errors.email = 'Email is required.';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }

  if (values.latitude.trim()) {
    const lat = Number(values.latitude);
    if (Number.isNaN(lat) || lat < -90 || lat > 90) {
      errors.latitude = 'Latitude must be between -90 and 90.';
    }
  }

  if (values.longitude.trim()) {
    const lng = Number(values.longitude);
    if (Number.isNaN(lng) || lng < -180 || lng > 180) {
      errors.longitude = 'Longitude must be between -180 and 180.';
    }
  }

  // A pin needs both halves; one on its own would put the facility nowhere.
  if (values.latitude.trim() && !values.longitude.trim() && !errors.latitude) errors.longitude = 'Add the longitude too, or clear the latitude.';
  if (values.longitude.trim() && !values.latitude.trim() && !errors.longitude) errors.latitude = 'Add the latitude too, or clear the longitude.';

  if (values.sportIds.length === 0) {
    errors.sportIds = 'Select at least one sport offered.';
  }

  return { ...errors, ...detailErrors(values) };
}

interface FacilityFormProps {
  formId: string;
  initialValues: FacilityFormValues;
  onSubmit: (values: FacilityFormValues, sports: Sport[]) => void;
}

export function FacilityForm({ formId, initialValues, onSubmit }: FacilityFormProps) {
  const [values, setValues] = useState<FacilityFormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});

  function setField<K extends keyof FacilityFormValues>(key: K, value: FacilityFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  const lat = Number(values.latitude);
  const lng = Number(values.longitude);
  const hasPin = values.latitude.trim() !== '' && values.longitude.trim() !== '';
  const pin = hasPin && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  const [showMap, setShowMap] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);

  function placePin(la: number, ln: number) {
    setValues((prev) => ({ ...prev, latitude: la.toFixed(5), longitude: ln.toFixed(5) }));
    setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
  }

  /** Fills the address and city from a found place, but never overwrites what the owner already typed (unless asked). */
  function applyPlace(place: GeoResult, overwrite: boolean) {
    const cityText = [place.area, place.city].filter(Boolean).join(', ');
    setValues((prev) => ({
      ...prev,
      address: overwrite || !prev.address.trim() ? place.label.slice(0, 300) : prev.address,
      city: (overwrite || !prev.city.trim()) && cityText ? cityText.slice(0, 100) : prev.city,
    }));
    setErrors((prev) => ({ ...prev, address: undefined, city: undefined }));
  }

  function pickPlace(place: GeoResult) {
    placePin(place.lat, place.lng);
    applyPlace(place, false);
    setShowMap(true);
  }

  const [lookingUp, setLookingUp] = useState(false);
  /** "Use the pin's address": the address at the pin, replacing the address field. */
  async function addressFromPin() {
    if (!pin) return;
    setLookingUp(true);
    setLocateError(null);
    try {
      const place = await geoService.reverse(pin.lat, pin.lng);
      if (place) applyPlace(place, true);
      else setLocateError('No address is known at that spot. Type it in the Address field.');
    } catch (err) {
      setLocateError(err instanceof Error ? err.message : 'Couldn’t look up the address.');
    } finally {
      setLookingUp(false);
    }
  }

  /** For owners filling the form at the venue itself. */
  function locateMe() {
    if (!('geolocation' in navigator)) {
      setLocateError('This browser can’t share your location. Pick the spot on the map instead.');
      return;
    }
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        placePin(pos.coords.latitude, pos.coords.longitude);
        setShowMap(true);
      },
      () => {
        setLocating(false);
        setLocateError('We couldn’t get your location. Allow location access, or pick the spot on the map.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    onSubmit({ ...values, equipment: filledEquipment(values) }, getSportsByIds(values.sportIds));
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Input
        label="Facility Name"
        required
        value={values.name}
        onChange={(e) => setField('name', e.target.value)}
        placeholder="e.g. Green Valley Arena"
        error={errors.name}
      />

      <Textarea
        label="Description"
        value={values.description}
        onChange={(e) => setField('description', e.target.value)}
        placeholder="Briefly describe the facility, surfaces and highlights"
        error={errors.description}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Address"
          required
          value={values.address}
          onChange={(e) => setField('address', e.target.value)}
          placeholder="Street, block, phase"
          error={errors.address}
        />
        <Input
          label="City"
          required
          value={values.city}
          onChange={(e) => setField('city', e.target.value)}
          placeholder="e.g. F-7, Islamabad"
          error={errors.city}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Phone"
          required
          value={values.phone}
          onChange={(e) => setField('phone', e.target.value)}
          placeholder="+92 300 1234567"
          error={errors.phone}
        />
        <Input
          label="Email"
          type="email"
          required
          value={values.email}
          onChange={(e) => setField('email', e.target.value)}
          placeholder="info@facility.pk"
          error={errors.email}
        />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-text">Map location</legend>
        <p className="text-xs text-text-muted">Optional, but players can only find you on the map and by distance once it’s set.</p>
        <AddressSearch onPick={pickPlace} label="Find the facility by address" />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => setShowMap((v) => !v)} aria-expanded={showMap}>
            <MapPin size={15} aria-hidden /> {showMap ? 'Hide map' : 'Pick on map'}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={locateMe} disabled={locating}>
            <Crosshair size={15} aria-hidden /> {locating ? 'Finding you…' : 'Use my current location'}
          </Button>
          {hasPin && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void addressFromPin()} disabled={lookingUp}>
              {lookingUp ? 'Looking up…' : 'Use the pin’s address'}
            </Button>
          )}
          {hasPin && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setValues((prev) => ({ ...prev, latitude: '', longitude: '' }))}>
              Clear location
            </Button>
          )}
        </div>
        {locateError && (
          <p role="alert" className="text-xs text-danger">
            {locateError}
          </p>
        )}
        {showMap && (
          <div>
            <PinPicker value={pin} onChange={(p) => placePin(p.lat, p.lng)} />
            <p className="mt-1 text-xs text-text-muted">Click where the entrance is. You can drag the pin to fine-tune it.</p>
          </div>
        )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Latitude"
          value={values.latitude}
          onChange={(e) => setField('latitude', e.target.value)}
          placeholder="33.7215"
          error={errors.latitude}
          inputMode="decimal"
        />
        <Input
          label="Longitude"
          value={values.longitude}
          onChange={(e) => setField('longitude', e.target.value)}
          placeholder="73.0560"
          inputMode="decimal"
          error={errors.longitude}
        />
      </div>
      </fieldset>

      <MultiSelect
        label="Sports Offered"
        required
        options={sportsCatalog.map((s) => ({ id: s.id, label: s.name }))}
        selectedIds={values.sportIds}
        onChange={(ids) => setField('sportIds', ids)}
        error={errors.sportIds}
      />

      <FacilityDetailFields values={values} errors={errors} onChange={setField} />

      <MultiSelect
        label="Other amenities"
        options={LISTED_AMENITIES.map((a) => ({ id: a, label: a }))}
        selectedIds={(values.amenities ?? []).filter((a) => (LISTED_AMENITIES as string[]).includes(a))}
        onChange={(ids) => setField('amenities', ids)}
      />

      <Select
        label="Status"
        required
        value={values.status}
        onChange={(e) => setField('status', e.target.value as FacilityFormValues['status'])}
      >
        {facilityStatusOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>
    </form>
  );
}
