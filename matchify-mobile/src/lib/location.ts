import * as Location from 'expo-location';
import { useCallback, useState } from 'react';

export interface Coords {
  lat: number;
  lng: number;
}

export type LocationState = { status: 'idle' | 'asking' | 'denied' | 'unavailable' } | { status: 'ready'; coords: Coords };

/** About 100 m: close enough to rank venues, and it keeps the exact spot off the server's logs. */
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The phone's location, asked for only when the person picks a "near me" filter. A refusal or a phone with location
 * off leaves Discover working as before; nothing is stored.
 */
export function useMyLocation() {
  const [state, setState] = useState<LocationState>({ status: 'idle' });
  const request = useCallback(async (): Promise<Coords | null> => {
    setState({ status: 'asking' });
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) {
        setState({ status: 'denied' });
        return null;
      }
      const position = (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const coords = { lat: round(position.coords.latitude), lng: round(position.coords.longitude) };
      setState({ status: 'ready', coords });
      return coords;
    } catch {
      setState({ status: 'unavailable' });
      return null;
    }
  }, []);
  return { state, request, coords: state.status === 'ready' ? state.coords : null };
}
