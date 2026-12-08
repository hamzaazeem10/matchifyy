import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, MapPin, Users } from 'lucide-react';

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(41,182,115,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(79,141,255,0.08),transparent_50%)]"
      />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 lg:grid-cols-2 lg:py-28">
        <div className="animate-fade-up">
          <span className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand-soft px-3 py-1 text-xs font-medium text-brand">
            <span className="h-1.5 w-1.5 rounded-full bg-brand" /> Indoor sports, simplified
          </span>
          <h1 className="mt-5 font-display text-5xl font-extrabold leading-[1.05] tracking-tight text-text sm:text-6xl">
            Find. Play. <span className="text-brand">Compete.</span>
          </h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-text-muted sm:text-lg">
            Discover indoor courts near you, book a slot in seconds, and join matches with players at your level —
            from futsal to padel, all in one place.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              to="/register?role=player"
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-sm font-semibold text-ink transition-colors hover:bg-brand-dim"
            >
              Find a Game <ArrowRight size={16} />
            </Link>
            <Link
              to="/register?role=ground_owner"
              className="inline-flex h-12 items-center justify-center rounded-xl border border-border bg-surface px-6 text-sm font-medium text-text transition-colors hover:bg-surface-raised"
            >
              List Your Facility
            </Link>
          </div>
          <p className="mt-6 text-xs text-text-faint">Free for players · Built for Pakistan&apos;s indoor sports community</p>
        </div>

        {/* Decorative product preview */}
        <div className="relative mx-auto hidden h-[420px] w-full max-w-md lg:block" aria-hidden="true">
          <div className="animate-float absolute left-0 top-4 w-72 rounded-2xl border border-border bg-surface p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-warning-soft px-2.5 py-1 text-[11px] font-medium text-warning">Intermediate</span>
              <span className="text-xs text-text-faint">Today · 8:00 PM</span>
            </div>
            <p className="mt-3 font-display text-lg font-bold text-text">Futsal</p>
            <p className="flex items-center gap-1 text-sm text-text-muted"><MapPin size={13} /> Green Valley Arena, F-7</p>
            <div className="mt-4 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1 text-text-muted"><Users size={13} /> 8 / 10 players</span>
              <span className="font-medium text-warning">2 needed</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border"><div className="h-full w-[80%] rounded-full bg-brand" /></div>
            <div className="mt-4 rounded-lg bg-brand py-2 text-center text-sm font-semibold text-ink">Join Match</div>
          </div>

          <div className="absolute bottom-6 right-0 w-64 rounded-2xl border border-brand/25 bg-surface-raised p-4 shadow-2xl">
            <div className="flex items-center gap-2 text-sm font-medium text-text">
              <CheckCircle2 size={17} className="text-brand" /> Booking confirmed
            </div>
            <p className="mt-2 text-xs text-text-muted">Court 2 · Tomorrow, 9:00 PM</p>
            <p className="mt-0.5 text-xs text-text-muted">PKR 3,000 · Paid</p>
          </div>
        </div>
      </div>
    </section>
  );
}
