import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, MapPin, Star } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { Reveal } from '@/components/landing/Reveal';
import { Skeleton } from '@/components/ui/Skeleton';
import { useCountUp } from '@/hooks/useCountUp';
import { useInView } from '@/hooks/useInView';
import { discoveryService } from '@/services/discoveryService';
import { statsService } from '@/services/statsService';
import type { PublicStats } from '@/services/statsService';
import { formatPKR } from '@/utils/formatters';
import { ACTION_IMAGE, sportImage } from '@/utils/sportImages';
import type { DiscoverFacility } from '@/types';

/** Left-aligned section title: a small orange kicker, then a big condensed headline. */
function SectionHeading({ eyebrow, title, subtitle, action, invert }: { eyebrow: string; title: string; subtitle?: string; action?: React.ReactNode; invert?: boolean }) {
  return (
    <div className="mb-10 flex flex-col justify-between gap-5 md:flex-row md:items-end">
      <div className="max-w-2xl">
        <p className={['flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em]', invert ? 'text-[#f08a55]' : 'text-brand'].join(' ')}>
          <span aria-hidden="true" className="h-px w-8 bg-current" />
          {eyebrow}
        </p>
        <h2 className={['display mt-3 text-4xl sm:text-5xl', invert ? 'text-white' : 'text-text'].join(' ')}>{title}</h2>
        {subtitle && <p className={['mt-4 max-w-xl', invert ? 'text-white/70' : 'text-text-muted'].join(' ')}>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

const ticker = ['Futsal', 'Cricket', 'Padel', 'Badminton', 'Basketball', 'Table Tennis', 'Squash', 'Tournaments', 'Open matches'];

/** A slow-moving strip of sports between the hero and the page (still when reduced motion is on). */
export function SportsTicker() {
  const row = [...ticker, ...ticker];
  return (
    <div className="overflow-hidden border-y border-border bg-surface py-4" aria-hidden="true">
      <div className="animate-marquee flex w-max gap-10 whitespace-nowrap">
        {row.map((t, i) => (
          <span key={i} className="flex items-center gap-10 font-display text-2xl font-semibold uppercase text-text">
            {t}
            <span className="h-2.5 w-2.5 rotate-45 bg-brand" />
          </span>
        ))}
      </div>
    </div>
  );
}

const features = [
  { title: 'Find facilities', body: 'Browse indoor venues by sport, price and rating, with live availability.' },
  { title: 'Book courts', body: 'Pick a court and a time and lock it in without a single phone call.' },
  { title: 'Join matches', body: 'Short a player? Join open matches that fit your level and your evening.' },
  { title: 'Find players', body: 'Get matched with players near you who play at your level.' },
  { title: 'Create teams', body: 'Build your squad, invite members and run the roster as captain.' },
  { title: 'Compete in tournaments', body: 'Register your team, follow the bracket and track the standings.' },
];

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-24">
      <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <SectionHeading eyebrow="Features" title="Everything you need to play" subtitle="One platform for players, captains and facility owners, from the first search to the final whistle." />
          <div className="relative hidden aspect-[4/5] overflow-hidden rounded-[28px] lg:block">
            <img src={sportImage('badminton')} alt="" loading="lazy" className="h-full w-full object-cover" />
            <div className="absolute bottom-4 left-4 right-4 rounded-2xl bg-surface/95 p-4 backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-wider text-text-faint">Tonight, 8:00 PM</p>
              <p className="mt-1 font-display text-lg font-semibold uppercase text-text">Badminton · Court 2</p>
              <p className="mt-0.5 text-sm text-text-muted">Paid to the venue, approved by the owner</p>
            </div>
          </div>
        </div>
        <ol className="grid content-start gap-px overflow-hidden rounded-[28px] border border-border bg-border sm:grid-cols-2">
          {features.map((f, i) => (
            <li key={f.title} className="group bg-surface p-7 transition-colors hover:bg-surface-raised">
              <span className="font-display text-5xl font-bold text-border-strong transition-colors group-hover:text-brand">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="mt-5 text-lg font-semibold uppercase text-text">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-text-muted">{f.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const steps = [
  { n: '01', title: 'Discover', body: 'Search nearby facilities and compare courts, prices and ratings.' },
  { n: '02', title: 'Book', body: 'Choose a slot, check the price and confirm your booking.' },
  { n: '03', title: 'Play', body: 'Show up and play, then rate the facility and the players you met.' },
];

/** The dark "pitch" band: the same in both themes. */
export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-24 px-3 sm:px-5">
      <div className="relative mx-auto max-w-[1400px] overflow-hidden rounded-[28px] bg-[#14170f] py-24">
        {/* pitch markings */}
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.07]" preserveAspectRatio="none" viewBox="0 0 1000 400">
          <g fill="none" stroke="#fff" strokeWidth="2">
            <rect x="20" y="20" width="960" height="360" />
            <line x1="500" y1="20" x2="500" y2="380" />
            <circle cx="500" cy="200" r="70" />
            <rect x="20" y="110" width="110" height="180" />
            <rect x="870" y="110" width="110" height="180" />
          </g>
        </svg>
        <div className="relative mx-auto max-w-6xl px-5">
          <SectionHeading invert eyebrow="How it works" title="From search to kick-off in three steps" />
          <div className="grid gap-5 md:grid-cols-3">
            {steps.map((s, i) => (
              <Reveal key={s.n} delayMs={i * 100}>
                <div className="h-full rounded-3xl border border-white/10 bg-white/[0.04] p-7">
                  <span className="display text-7xl text-transparent [-webkit-text-stroke:1.5px_#f08a55]">{s.n}</span>
                  <h3 className="mt-4 text-2xl font-semibold uppercase text-white">{s.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/65">{s.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const sports = [
  { name: 'Futsal', blurb: '5-a-side on turf' },
  { name: 'Cricket', blurb: 'Nets and box cricket' },
  { name: 'Padel', blurb: 'Glass-walled courts' },
  { name: 'Basketball', blurb: 'Indoor hardcourt' },
  { name: 'Badminton', blurb: 'Wooden-floor courts' },
  { name: 'Table Tennis', blurb: 'Club tables' },
];

export function PopularSports() {
  return (
    <section id="sports" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-24">
      <SectionHeading
        eyebrow="Popular sports"
        title="Whatever you play, we've got a court"
        action={
          <Link to="/register?role=player" className="inline-flex h-11 items-center gap-2 self-start rounded-full border border-text px-5 text-sm font-semibold uppercase tracking-wide text-text transition-colors hover:bg-text hover:text-surface md:self-auto">
            Browse courts <ArrowRight size={16} aria-hidden="true" />
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {sports.map((s, i) => (
          <Reveal key={s.name} delayMs={i * 50}>
            <div className="group relative aspect-[4/3] overflow-hidden rounded-3xl bg-pitch-deep">
              <img src={sportImage(s.name)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
              <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
              <span aria-hidden="true" className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0b0d07] transition-transform group-hover:rotate-45">
                <ArrowUpRight size={16} />
              </span>
              <div className="absolute bottom-0 left-0 p-5">
                <h3 className="display text-2xl text-white sm:text-3xl">{s.name}</h3>
                <p className="mt-1 text-sm text-white/75">{s.blurb}</p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export function FeaturedFacilities() {
  const [facilities, setFacilities] = useState<DiscoverFacility[] | null>(null);

  useEffect(() => {
    let active = true;
    // The public directory (no sign-in needed), best rated first.
    discoveryService
      .search({ sort: 'rating', pageSize: 3 })
      .then((r) => active && setFacilities(r.data))
      .catch(() => active && setFacilities([]));
    return () => {
      active = false;
    };
  }, []);

  if (facilities && facilities.length === 0) return null;
  return (
    <section id="facilities" className="scroll-mt-24 bg-surface py-24">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading eyebrow="Featured facilities" title="Top-rated places to play" subtitle="Rated by players who booked and played there." />
        <div className="grid gap-5 md:grid-cols-3">
          {facilities === null
            ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-80 rounded-3xl" />)
            : facilities.map((f, i) => (
                <Reveal key={f.id} delayMs={i * 80}>
                  <article className="group overflow-hidden rounded-3xl border border-border bg-ink p-2 transition-shadow hover:shadow-[0_18px_40px_-20px_rgba(11,13,7,0.45)]">
                    <div className="relative h-44 overflow-hidden rounded-[20px]">
                      <img src={sportImage(f.sports[0]?.name)} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                      <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#0b0d07]">
                        <Star size={12} fill="#c9952b" stroke="#c9952b" aria-hidden="true" />
                        {f.reviewsCount > 0 ? `${f.rating.toFixed(1)} (${f.reviewsCount})` : 'New'}
                      </span>
                    </div>
                    <div className="px-3 pb-3 pt-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-brand">{f.sports.map((s) => s.name).join(' · ')}</p>
                      <h3 className="mt-1.5 font-display text-xl font-semibold uppercase text-text">{f.name}</h3>
                      <p className="mt-1 flex items-center gap-1 text-sm text-text-muted">
                        <MapPin size={13} aria-hidden="true" /> {f.area}, {f.region}
                      </p>
                      <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
                        <p className="text-sm text-text-muted">
                          From <span className="font-display text-lg font-semibold text-text">{formatPKR(f.startingPricePerHour)}</span>
                          <span className="text-text-faint"> / hr</span>
                        </p>
                        <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-on-brand">
                          <ArrowUpRight size={16} />
                        </span>
                      </div>
                    </div>
                  </article>
                </Reveal>
              ))}
        </div>
      </div>
    </section>
  );
}

function Counter({ target, label }: { target: number; label: string }) {
  const { ref, inView } = useInView<HTMLDivElement>(0.4);
  const value = useCountUp(target, inView, 1200);
  return (
    <div ref={ref} className="border-l-2 border-brand pl-5">
      <p className="display text-5xl tabular-nums text-text sm:text-6xl">{value.toLocaleString('en-PK')}</p>
      <p className="mt-2 text-sm font-medium uppercase tracking-wider text-text-muted">{label}</p>
    </div>
  );
}

/** Real numbers from the platform; a number that is still zero isn't shown. */
export function Stats() {
  const [stats, setStats] = useState<PublicStats | null>(null);
  useEffect(() => {
    let active = true;
    statsService
      .publicStats()
      .then((s) => active && setStats(s))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const items = stats
    ? [
        { target: stats.facilities, label: stats.facilities === 1 ? 'Facility' : 'Facilities' },
        { target: stats.players, label: stats.players === 1 ? 'Player' : 'Players' },
        { target: stats.gamesPlayed, label: 'Games played' },
        { target: stats.openMatches, label: stats.openMatches === 1 ? 'Open match' : 'Open matches' },
      ].filter((i) => i.target > 0)
    : [];
  if (items.length < 2) return null;
  return (
    <section className="mx-auto max-w-6xl px-5 py-24" aria-label="Matchify in numbers">
      <div className={['grid grid-cols-2 gap-10', items.length === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3'].join(' ')}>
        {items.map((i) => (
          <Counter key={i.label} target={i.target} label={i.label} />
        ))}
      </div>
    </section>
  );
}

const audiences: { title: string; sport: string; points: string[] }[] = [
  { title: 'Players', sport: 'futsal', points: ['Book a court in a minute, pay the venue directly from your bank app', 'Join open matches near you, or open your own booking to others', 'Suggestions at the times and places you usually play'] },
  { title: 'Team captains', sport: 'cricket', points: ['Build a squad and invite players', 'Enter tournaments and leagues', 'Track rivalries and arrange rematches'] },
  { title: 'Facility owners', sport: 'basketball', points: ['Courts, slots and peak pricing in one schedule', 'Bookings, payments and attendance with front-desk staff', 'No-show alerts and a demand forecast for the week ahead'] },
];

export function Audiences() {
  return (
    <section className="bg-surface py-24">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading eyebrow="Built for everyone on the court" title="One place for players, captains and owners" />
        <div className="grid gap-5 md:grid-cols-3">
          {audiences.map((a, i) => (
            <Reveal key={a.title} delayMs={i * 80}>
              <div className="h-full overflow-hidden rounded-3xl border border-border bg-ink">
                <div className="relative h-36">
                  <img src={sportImage(a.sport)} alt="" loading="lazy" className="h-full w-full object-cover" />
                  <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
                  <h3 className="display absolute bottom-4 left-5 text-3xl text-white">{a.title}</h3>
                </div>
                <ul className="flex flex-col gap-3 p-6 text-sm text-text-muted">
                  {a.points.map((p) => (
                    <li key={p} className="flex gap-3">
                      <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rotate-45 bg-brand" />
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section className="px-3 py-24 sm:px-5">
      <div className="relative mx-auto grid max-w-6xl overflow-hidden rounded-[28px] bg-[#b4471e] md:grid-cols-[1.2fr_0.8fr]">
        <div className="relative z-10 p-10 sm:p-14">
          <h2 className="display text-5xl text-white sm:text-6xl">Your next game starts here.</h2>
          <p className="mt-4 max-w-md text-white/85">Create a free account and book your first court in minutes.</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to="/register?role=player" className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-7 text-sm font-semibold uppercase tracking-wide text-[#0b0d07] hover:bg-[#0b0d07] hover:text-white">
              Find a Game <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link to="/register?role=ground_owner" className="inline-flex h-12 items-center justify-center rounded-full px-7 text-sm font-semibold uppercase tracking-wide text-white ring-1 ring-white/60 hover:bg-white/10">
              List Your Facility
            </Link>
          </div>
        </div>
        <div className="relative hidden min-h-[320px] md:block">
          <img src={ACTION_IMAGE} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#b4471e] via-[#b4471e]/20 to-transparent" />
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 px-5 py-10 sm:flex-row">
        <Logo size={30} tagline />
        <nav className="flex flex-wrap justify-center gap-6 text-sm font-medium text-text-muted" aria-label="Footer">
          <a href="#features" className="hover:text-brand">Features</a>
          <a href="#facilities" className="hover:text-brand">Facilities</a>
          <Link to="/login" className="hover:text-brand">Sign in</Link>
          <Link to="/register" className="hover:text-brand">Register</Link>
        </nav>
        <p className="text-xs text-text-faint">© 2026 Matchify. Photos: Unsplash.</p>
      </div>
    </footer>
  );
}
