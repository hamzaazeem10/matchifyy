import type { Region } from '@/types';

/** "F-7, Islamabad" -> { area: "F-7", region: "Islamabad" } (the `grounds.city` column holds both). */
export function parseLocation(city: string): { area: string; region: Region } {
  const parts = city.split(',').map((p) => p.trim());
  return { area: parts[0], region: (parts.length > 1 ? parts[parts.length - 1] : parts[0]) as Region };
}
