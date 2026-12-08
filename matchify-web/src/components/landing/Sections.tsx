import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CalendarCheck, MapPin, Search, Shield, Star, Trophy, Users, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Reveal } from '@/components/landing/Reveal';
import { Skeleton } from '@/components/ui/Skeleton';
import { useCountUp } from '@/hooks/useCountUp';
import { useInView } from '@/hooks/useInView';
import { discoveryService } from '@/services/discoveryService';
import { statsService } from '@/services/statsService';
import type { PublicStats } from '@/services/statsService';
import { formatPKR } from '@/utils/formatters';
import type { DiscoverFacility } from '@/types';

function SectionHeading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: string }) {
  return (
    <div className="mx-auto mb-12 max-w-2xl text-center">
      <p className="text-xs font-semibold uppercase tracking-wider text-brand">{eyebrow}</p>
      <h2 className="mt-2 text-3xl text-text sm:text-4xl">{title}</h2>
      {subtitle && <p className="mt-3 text-text-muted">{subtitle}</p>}
    </div>
  );
}

const features: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: Search, title: 'Find facilities', body: 'Browse indoor venues by sport, price and rating, with live availability.' },
  { icon: CalendarCheck, title: 'Book courts', body: 'Pick a court and time slot and lock it in without a single phone call.' },
  { icon: Zap, title: 'Join matches', body: 'Short a player? Join open matches that fit your skill level and schedule.' },
  { icon: Users, title: 'Find players', body: 'Get matched with players near you who play at your level.' },
  { icon: Users, title: 'Create teams', body: 'Build your squad, invite members and manage your roster as captain.' },
  { icon: Trophy, title: 'Compete in tournaments', body: 'Register your team, follow brackets and track standings.' },
];

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
      <SectionHeading eyebrow="Features" title="Everything you need to play" subtitle="One platform for players, captains and facility owners." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {features.map((f, i) => (
          <Reveal key={f.title} delayMs={i * 60}>
            <div className="h-full rounded-2xl border border-border bg-surface p-6 transition-colors hover:border-brand/30">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft">
                <f.icon size={20} className="text-brand" />
              </span>
              <h3 className="mt-4 text-base text-text">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{f.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

const steps = [
  { n: '01', title: 'Discover', body: 'Search nearby facilities and compare courts, prices and ratings.' },
  { n: '02', title: 'Book', body: 'Choose a slot, review the price and confirm your booking.' },
  { n: '03', title: 'Play', body: 'Show up, play, then rate the facility and the players you met.' },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-20 border-y border-border bg-surface/50 py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading eyebrow="How it works" title="From search to kick-off in three steps" />
        <div className="grid gap-6 md:grid-cols-3">
          {steps.map((s, i) => (
            <Reveal key={s.n} delayMs={i * 100}>
              <div className="rounded-2xl border border-border bg-surface p-6">
                <span className="font-display text-4xl font-extrabold text-brand/30">{s.n}</span>
                <h3 className="mt-2 text-lg text-text">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{s.body}</p>
              </div>
            </Reveal>
          ))}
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
    <section id="sports" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
      <SectionHeading eyebrow="Popular sports" title="Whatever you play, we've got a court" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {sports.map((s, i) => (
          <Reveal key={s.name} delayMs={i * 50}>
            <div className="group relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-surface-raised to-surface p-6 transition-colors hover:border-brand/30">
              <div aria-hidden="true" className="absolute -right-4 -top-4 h-20 w-20 rounded-full bg-brand/10 transition-transform duration-500 group-hover:scale-125" />
              <h3 className="relative text-lg text-text">{s.name}</h3>
              <p className="relative mt-1 text-sm text-text-muted">{s.blurb}</p>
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
    <section id="facilities" className="scroll-mt-20 border-y border-border bg-surface/50 py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading eyebrow="Featured facilities" title="Top-rated places to play" />
        <div className="grid gap-5 md:grid-cols-3">
          {facilities === null
            ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-64" />)
            : facilities.map((f, i) => (
                <Reveal key={f.id} delayMs={i * 80}>
                  <article className="overflow-hidden rounded-2xl border border-border bg-surface transition-colors hover:border-brand/30">
                    <div className="flex h-32 items-end bg-gradient-to-br from-brand/25 via-surface-hover to-surface-raised p-4">
                      <span className="flex items-center gap-1 rounded-full bg-ink/60 px-2.5 py-1 text-xs text-warning">
                        <Star size={12} fill="currentColor" aria-hidden="true" />
                        {f.reviewsCount > 0 ? `${f.rating.toFixed(1)} (${f.reviewsCount})` : 'New'}
                      </span>
                    </div>
                    <div className="p-5">
                      <h3 className="text-base text-text">{f.name}</h3>
                      <p className="mt-1 flex items-center gap-1 text-sm text-text-muted">
                        <MapPin size={13} aria-hidden="true" /> {f.area}, {f.region}
                      </p>
                      <p className="mt-3 text-sm text-text-muted">{f.sports.map((s) => s.name).join(' · ')}</p>
                      <p className="mt-3 text-sm">
                        From <span className="font-semibold text-text">{formatPKR(f.startingPricePerHour)}</span>
                        <span className="text-text-faint"> / hr</span>
                      </p>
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
    <div ref={ref} className="text-center">
      <p className="font-display text-4xl font-extrabold tabular-nums text-text sm:text-5xl">
        {value.toLocaleString('en-PK')}
      </p>
      <p className="mt-1 text-sm text-text-muted">{label}</p>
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
    <section className="mx-auto max-w-6xl px-5 py-20" aria-label="Matchify in numbers">
      <div className={['grid grid-cols-2 gap-8', items.length === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3'].join(' ')}>
        {items.map((i) => (
          <Counter key={i.label} target={i.target} label={i.label} />
        ))}
      </div>
    </section>
  );
}

const audiences: { icon: LucideIcon; title: string; points: string[] }[] = [
  { icon: Users, title: 'Players', points: ['Book a court in a minute, pay by wallet, bank transfer or at the venue', 'Join open matches near you, or open your own booking to others', 'Suggestions at the times and places you usually play'] },
  { icon: Shield, title: 'Team captains', points: ['Build a squad and invite players', 'Enter tournaments and leagues', 'Track rivalries and arrange rematches'] },
  { icon: Building2, title: 'Facility owners', points: ['Courts, slots and peak pricing in one schedule', 'Bookings, payments and attendance with front-desk staff', 'No-show alerts and a demand forecast for the week ahead'] },
];

export function Audiences() {
  return (
    <section className="border-y border-border bg-surface/50 py-20">
      <div className="mx-auto max-w-6xl px-5">
        <SectionHeading eyebrow="Built for everyone on the court" title="One place for players, captains and owners" />
        <div className="grid gap-5 md:grid-cols-3">
          {audiences.map((a, i) => (
            <Reveal key={a.title} delayMs={i * 80}>
              <div className="h-full rounded-2xl border border-border bg-surface p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <a.icon size={18} aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-base text-text">{a.title}</h3>
                <ul className="mt-3 flex flex-col gap-2 text-sm text-text-muted">
                  {a.points.map((p) => (
                    <li key={p} className="flex gap-2">
                      <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-brand" />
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
    <section className="mx-auto max-w-6xl px-5 py-20">
      <div className="relative overflow-hidden rounded-3xl border border-brand/20 bg-gradient-to-br from-brand-soft to-surface p-10 text-center sm:p-14">
        <h2 className="text-3xl text-text sm:text-4xl">Your next game starts here.</h2>
        <p className="mx-auto mt-3 max-w-md text-text-muted">Create a free account and book your first court in minutes.</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to="/register?role=player" className="inline-flex h-12 items-center justify-center rounded-xl bg-brand px-6 text-sm font-semibold text-ink hover:bg-brand-dim">
            Find a Game
          </Link>
          <Link to="/register?role=ground_owner" className="inline-flex h-12 items-center justify-center rounded-xl border border-border bg-surface px-6 text-sm text-text hover:bg-surface-raised">
            List Your Facility
          </Link>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 sm:flex-row">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-[13px] font-bold text-ink">M</span>
          <span className="font-display text-[15px] font-bold text-text">Matchify</span>
          <span className="text-xs text-text-faint">· Find. Play. Compete.</span>
        </div>
        <nav className="flex gap-5 text-sm text-text-muted" aria-label="Footer">
          <a href="#features" className="hover:text-text">Features</a>
          <a href="#facilities" className="hover:text-text">Facilities</a>
          <Link to="/login" className="hover:text-text">Sign in</Link>
          <Link to="/register" className="hover:text-text">Register</Link>
        </nav>
        <p className="text-xs text-text-faint">© 2026 Matchify. All rights reserved.</p>
      </div>
    </footer>
  );
}
