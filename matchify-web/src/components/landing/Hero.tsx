import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CalendarCheck, MapPin, Users } from 'lucide-react';
import { HERO_IMAGE, sportImage } from '@/utils/sportImages';

const quick = [
  { sport: 'Futsal', note: '5-a-side turf' },
  { sport: 'Cricket', note: 'Nets & box cricket' },
  { sport: 'Padel', note: 'Glass courts' },
  { sport: 'Badminton', note: 'Wooden floors' },
];

/**
 * Full-bleed match photo in a rounded frame, a big condensed headline and orange pill actions; the sport cards sit on
 * the bottom edge of the photo. The photo is the same in both themes, so the text on it is always white.
 */
export function Hero() {
  return (
    <section className="-mt-[76px] px-3 sm:px-5">
      <div className="relative mx-auto max-w-[1400px] overflow-hidden rounded-b-[28px] rounded-t-[28px] bg-pitch-deep">
        <img
          src={HERO_IMAGE}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover object-[center_40%]"
          fetchPriority="high"
        />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/45 to-black/10" />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/70 to-transparent" />

        <div className="relative mx-auto max-w-6xl px-5 pb-10 pt-36 sm:pt-40 lg:pb-12 lg:pt-44">
          <div className="animate-fade-up max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/12 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/25 backdrop-blur">
              <span className="flex -space-x-1.5" aria-hidden="true">
                {['futsal', 'cricket', 'padel'].map((s) => (
                  <img key={s} src={sportImage(s)} alt="" className="h-5 w-5 rounded-full object-cover ring-2 ring-black/40" />
                ))}
              </span>
              Indoor sports in Islamabad &amp; Rawalpindi
            </span>
            <h1 className="display mt-6 text-[52px] text-white sm:text-7xl lg:text-[88px]">
              Find. Play.
              <br />
              <span className="text-[#f08a55]">Compete.</span>
            </h1>
            <p className="mt-6 max-w-lg text-base leading-relaxed text-white/80 sm:text-lg">
              Discover indoor courts near you, book a slot in seconds, and join matches with players at your level, from
              futsal to padel, all in one place.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                to="/register?role=player"
                className="group inline-flex h-13 items-center justify-center gap-3 rounded-full bg-brand py-3.5 pl-7 pr-3 text-sm font-semibold uppercase tracking-wide text-white transition-colors hover:bg-brand-dim"
              >
                Find a Game
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 transition-transform group-hover:translate-x-0.5">
                  <ArrowRight size={16} aria-hidden="true" />
                </span>
              </Link>
              <Link
                to="/register?role=ground_owner"
                className="inline-flex items-center justify-center rounded-full px-7 py-3.5 text-sm font-semibold uppercase tracking-wide text-white ring-1 ring-white/45 transition-colors hover:bg-white hover:text-[#0b0d07]"
              >
                List Your Facility
              </Link>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-white/70">
              <li className="flex items-center gap-1.5"><CalendarCheck size={14} aria-hidden="true" /> Book without a phone call</li>
              <li className="flex items-center gap-1.5"><Users size={14} aria-hidden="true" /> Players at your level</li>
              <li className="flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" /> Free for players</li>
            </ul>
          </div>

          {/* Sport cards on the photo's bottom edge, as in a shop's featured row. */}
          <div className="mt-14 hidden items-end justify-between gap-6 lg:flex">
            <p className="display max-w-[10ch] text-2xl text-white">Pick your game tonight</p>
            <div className="grid grid-cols-4 gap-3">
              {quick.map((q) => (
                <a
                  key={q.sport}
                  href="#sports"
                  className="group w-40 overflow-hidden rounded-2xl bg-surface p-2 shadow-lg transition-transform hover:-translate-y-1"
                >
                  <div className="relative h-24 overflow-hidden rounded-xl">
                    <img src={sportImage(q.sport)} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                    <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-surface text-text">
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </span>
                  </div>
                  <p className="mt-2 px-1 font-display text-sm font-semibold uppercase text-text">{q.sport}</p>
                  <p className="px-1 pb-1 text-[11px] text-text-faint">{q.note}</p>
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
