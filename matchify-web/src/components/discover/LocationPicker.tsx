import { LoaderCircle, MapPin, Navigation, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { LOCATION_PRESETS } from '@/data/locations';
import type { UserLocation } from '@/types';

interface LocationPickerProps {
  location: UserLocation | null;
  locating: boolean;
  error: string | null;
  onSelect: (location: UserLocation | null) => void;
  onLocateDevice: () => void;
}

export function LocationPicker({ location, locating, error, onSelect, onLocateDevice }: LocationPickerProps) {
  const selectValue = location ? (location.source === 'preset' ? location.label : '__custom') : '';

  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <p className="flex shrink-0 items-center gap-2 text-sm text-text">
          <MapPin size={16} className="text-brand" /> Your location
        </p>
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            aria-label="Choose your area"
            value={selectValue}
            onChange={(e) => {
              if (e.target.value === '') onSelect(null);
              else if (e.target.value !== '__custom') onSelect(LOCATION_PRESETS.find((p) => p.label === e.target.value) ?? null);
            }}
            className="sm:max-w-xs"
          >
            <option value="">Not set</option>
            {location && location.source !== 'preset' && <option value="__custom">{location.label}</option>}
            {LOCATION_PRESETS.map((p) => (
              <option key={p.label} value={p.label}>
                {p.label}
              </option>
            ))}
          </Select>
          <Button variant="secondary" size="sm" disabled={locating} icon={locating ? <LoaderCircle size={14} className="animate-spin" /> : <Navigation size={14} />} onClick={onLocateDevice}>
            {locating ? 'Locating…' : 'Use my location'}
          </Button>
          {location && (
            <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={() => onSelect(null)}>
              Clear
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-warning">
          {error}
        </p>
      )}
      {!location && !error && <p className="mt-2 text-xs text-text-faint">Set your area to see how far each facility is and sort by nearest. Your location stays on this device.</p>}
    </div>
  );
}
