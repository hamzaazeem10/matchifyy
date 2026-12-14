import { useRef } from 'react';
import { useScrollFade } from '@/hooks/useScrollFade';
import type { FacilityWithDetails } from '@/types';

interface FacilitySelectorProps {
  facilities: FacilityWithDetails[];
  selectedId: string | 'all';
  onSelect: (id: string | 'all') => void;
  courtCountByFacility: Record<string, number>;
  totalCourtCount: number;
}

export function FacilitySelector({
  facilities,
  selectedId,
  onSelect,
  courtCountByFacility,
  totalCourtCount,
}: FacilitySelectorProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(rowRef);
  return (
    <div ref={rowRef} role="group" aria-label="Filter by facility" className={['scrollbar-none flex gap-2 relative overflow-x-auto pb-1', fade].join(' ')}>
      <button
        type="button"
        aria-pressed={selectedId === 'all'}
        onClick={() => onSelect('all')}
        className={[
          'flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm transition-colors',
          selectedId === 'all'
            ? 'border-brand/30 bg-brand-soft text-brand font-medium'
            : 'border-border bg-surface text-text-muted hover:text-text',
        ].join(' ')}
      >
        All Facilities
        <span className="text-xs">({totalCourtCount})</span>
      </button>

      {facilities.map((facility) => (
        <button
          key={facility.id}
          type="button"
          aria-pressed={selectedId === facility.id}
          onClick={() => onSelect(facility.id)}
          className={[
            'flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm transition-colors',
            selectedId === facility.id
              ? 'border-brand/30 bg-brand-soft text-brand font-medium'
              : 'border-border bg-surface text-text-muted hover:text-text',
          ].join(' ')}
        >
          {facility.name}
          <span className="text-xs">({courtCountByFacility[facility.id] ?? 0})</span>
        </button>
      ))}
    </div>
  );
}
