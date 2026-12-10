import type { DiscoveredVerification } from '@/types';

/** How each confirmation level is shown: map marker colour, badge tone, a short label and what it means. */
export const VERIFICATION: Record<DiscoveredVerification, { color: string; tone: 'brand' | 'warning' | 'neutral'; label: string; meaning: string }> = {
  verified: { color: '#2f9e6e', tone: 'brand', label: 'Verified', meaning: 'Two independent public sources agree on its name and location.' },
  partially_verified: { color: '#c9952b', tone: 'warning', label: 'Partly verified', meaning: 'A named place on OpenStreetMap, not yet confirmed by a second source.' },
  unverified: { color: '#8a8f7f', tone: 'neutral', label: 'Unverified', meaning: 'Its record is too vague or contradictory to confirm (for example a name like “Tennis Court”).' },
};

export const DISCOVERED_NOTICE =
  'Found on public map data. It is not a Matchify venue: it may not be open to the public, and booking is not available or confirmed here.';

export const OSM_ATTRIBUTION_HTML = { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };
