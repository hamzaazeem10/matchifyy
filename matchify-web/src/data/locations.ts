import type { UserLocation } from '@/types';

// Pick-your-area presets for the launch market, so distance works without sharing a live location.
export const LOCATION_PRESETS: UserLocation[] = [
  { label: 'F-7, Islamabad', lat: 33.7215, lng: 73.056, source: 'preset' },
  { label: 'Blue Area, Islamabad', lat: 33.71, lng: 73.06, source: 'preset' },
  { label: 'E-9 (Air University), Islamabad', lat: 33.709, lng: 73.018, source: 'preset' },
  { label: 'G-11, Islamabad', lat: 33.6685, lng: 72.9985, source: 'preset' },
  { label: 'Saddar, Rawalpindi', lat: 33.597, lng: 73.048, source: 'preset' },
  { label: 'Bahria Town, Rawalpindi', lat: 33.52, lng: 73.105, source: 'preset' },
];
