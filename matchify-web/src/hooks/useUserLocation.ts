import { useCallback, useState } from 'react';
import type { UserLocation } from '@/types';

const STORAGE_KEY = 'matchify_location';

function readStored(): UserLocation | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as UserLocation) : null;
  } catch {
    return null;
  }
}

// A shared or clicked position is remembered only to about 100 m, never to the metre.
const coarse = (l: UserLocation): UserLocation =>
  l.source === 'preset' ? l : { ...l, lat: Math.round(l.lat * 1e3) / 1e3, lng: Math.round(l.lng * 1e3) / 1e3 };

function store(location: UserLocation | null) {
  try {
    if (location) localStorage.setItem(STORAGE_KEY, JSON.stringify(coarse(location)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode): the choice just won't persist */
  }
}

/** What went wrong, in words, with the way forward. Codes: 1 denied, 2 unavailable (GPS or location off), 3 timeout. */
export function geolocationMessage(err: { code: number }): string {
  if (err.code === 1) return 'Location permission was denied for this site. Allow it in your browser’s site settings, or choose your area instead.';
  if (err.code === 2) return 'Your device couldn’t find its position (location or GPS may be switched off). Choose your area instead.';
  if (err.code === 3) return 'Finding your position took too long. Try again, or choose your area instead.';
  return 'We couldn’t find your location. Choose your area instead.';
}

/**
 * The player's location for distance features: a preset area or the device's position (only when asked).
 * Asked for once per click (never watched). Remembered on this device only, to about 100 m. It leaves the device only
 * when a venue page asks the API for a road route, rounded to about 11 m and never stored there.
 */
export function useUserLocation() {
  const [location, setLocationState] = useState<UserLocation | null>(readStored);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setLocation = useCallback((next: UserLocation | null) => {
    setLocationState(next);
    setError(null);
    store(next);
  }, []);

  const locateDevice = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Your browser can’t share its location. Choose your area instead.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setLocation({ label: 'Your current location', lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'device' });
      },
      (err) => {
        setLocating(false);
        setError(geolocationMessage(err));
      },
      { timeout: 10_000, maximumAge: 300_000, enableHighAccuracy: false }
    );
  }, [setLocation]);

  return { location, locating, error, setLocation, locateDevice };
}
