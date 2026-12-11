import { useId, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { geoService, OSM_ATTRIBUTION, type GeoResult } from '@/services/geoService';

/**
 * Find a place by typing its address, then pick one of the results (OpenStreetMap data). Searches only when the user
 * presses Search or Enter, never per keystroke, as the free service's usage policy requires.
 */
export function AddressSearch({ onPick, label = 'Search for the address' }: { onPick: (place: GeoResult) => void; label?: string }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<GeoResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(e?: FormEvent) {
    e?.preventDefault();
    if (q.trim().length < 3) {
      setError('Type at least 3 characters, e.g. “F-7 Markaz, Islamabad”.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResults(await geoService.search(q.trim()));
    } catch (err) {
      setResults(null);
      setError(err instanceof Error ? err.message : 'Address search isn’t available right now.');
    } finally {
      setBusy(false);
    }
  }

  // Enter inside the facility form must search, not submit the whole form.
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') void search(e as unknown as FormEvent);
  }

  function pick(place: GeoResult) {
    onPick(place);
    setResults(null);
    setQ(place.label);
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`${id}-q`} className="text-xs font-medium text-text-muted">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={`${id}-q`}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="e.g. Street 21, F-7/2, Islamabad"
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface-raised px-3 text-sm text-text placeholder:text-text-faint focus:border-brand/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          aria-describedby={error ? `${id}-err` : undefined}
        />
        <Button type="button" variant="secondary" size="sm" onClick={() => void search()} disabled={busy}>
          {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Search size={15} aria-hidden />} Search
        </Button>
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {results && (
        <div>
          {results.length === 0 ? (
            <p className="text-xs text-text-muted">No places found. Try a nearby landmark or sector, or place the pin on the map.</p>
          ) : (
            <ul aria-label="Address results" className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {results.map((r) => (
                <li key={`${r.lat},${r.lng}`}>
                  <button type="button" onClick={() => pick(r)} className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm text-text hover:bg-surface-raised focus-visible:bg-surface-raised focus-visible:outline-none">
                    <MapPin size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                    <span>{r.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-[11px] text-text-faint">Search results {OSM_ATTRIBUTION}</p>
        </div>
      )}
    </div>
  );
}
