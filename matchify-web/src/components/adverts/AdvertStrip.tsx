import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { AdvertCard } from '@/components/adverts/AdvertCard';
import { advertService } from '@/services/advertService';
import type { PublicAdvert } from '@/types';

const TURN_MS = 8000;
const calm = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The adverts running now, one at a time. They turn by themselves, stop while someone is reading (pointer or keyboard
 * on them) or presses pause, and never move for people who asked for less motion. Nothing shows when there are none or
 * they can't be loaded: an advert is never worth an error message.
 */
export function AdvertStrip() {
  const [adverts, setAdverts] = useState<PublicAdvert[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(calm);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    let active = true;
    advertService
      .active()
      .then((list) => active && setAdverts(list))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const many = adverts.length > 1;
  useEffect(() => {
    if (!many || paused || reading) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % adverts.length), TURN_MS);
    return () => window.clearInterval(timer);
  }, [many, paused, reading, adverts.length, index]);

  const current = adverts[index % Math.max(1, adverts.length)];
  if (!current) return null;
  const turn = (by: number) => setIndex((i) => (i + by + adverts.length) % adverts.length);
  const control = 'flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface text-text-muted hover:border-brand hover:text-brand';

  return (
    <section aria-label="Adverts from venues" onMouseEnter={() => setReading(true)} onMouseLeave={() => setReading(false)} onFocus={() => setReading(true)} onBlur={() => setReading(false)}>
      <h2 className="sr-only">Adverts from venues</h2>
      <div key={current.id} className="animate-slide-in">
        <AdvertCard advert={current} />
      </div>
      {many && (
        <div className="mt-2.5 flex items-center justify-end gap-2">
          <span className="mr-1 text-xs tabular-nums text-text-muted">
            <span className="sr-only">Showing </span>
            {(index % adverts.length) + 1} of {adverts.length}
          </span>
          <button type="button" className={control} onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Play adverts' : 'Pause adverts'}>
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
          <button type="button" className={control} onClick={() => turn(-1)} aria-label="Previous advert">
            <ChevronLeft size={16} />
          </button>
          <button type="button" className={control} onClick={() => turn(1)} aria-label="Next advert">
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </section>
  );
}
