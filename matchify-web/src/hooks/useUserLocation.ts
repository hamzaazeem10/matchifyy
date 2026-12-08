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

function store(location: UserLocation | null) {
  try {
    if (location) localStorage.setItem(STORAGE_KEY, JSON.stringify(location));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable (private mode): the choice just won't persist */
  }
}

/**
 * The player's location for distance features: a preset area or the device's position (only when asked).
 * Remembered locally; nothing is sent anywhere.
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
        setError(err.code === err.PERMISSION_DENIED ? 'Location permission was denied. Choose your area instead.' : 'We couldn’t find your location. Choose your area instead.');
      },
      { timeout: 8000, maximumAge: 300_000 }
    );
  }, [setLocation]);

  return { location, locating, error, setLocation, locateDevice };
}
