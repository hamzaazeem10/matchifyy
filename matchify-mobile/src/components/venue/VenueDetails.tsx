import type { VenueDetails as Details } from '@/api/types';
import { Group, Row } from '@/components/ui/Surface';

const LIGHTING = { none: '', partial: 'Some courts are lit', full: 'All courts are lit' };

/** Lighting, parking and equipment; nothing when the venue states none of them. */
export function VenueDetails({ venue: v }: { venue: Details }) {
  const rows = [
    v.lighting && v.lighting !== 'none' ? { label: 'Floodlights', detail: LIGHTING[v.lighting] } : null,
    v.parkingAvailable ? { label: 'Parking', detail: v.parkingSpaces ? `${v.parkingSpaces} ${v.parkingSpaces === 1 ? 'space' : 'spaces'}` : 'Available' } : null,
    v.equipment?.length ? { label: 'Equipment', detail: v.equipment.map((e) => `${e.name} (${e.quantity})`).join(', ') } : null,
  ].filter((r) => r !== null);
  if (!rows.length) return null;
  return (
    <Group title="At the venue">
      {rows.map((r, i) => (
        <Row key={r.label} label={r.label} detail={r.detail} last={i === rows.length - 1} />
      ))}
    </Group>
  );
}
