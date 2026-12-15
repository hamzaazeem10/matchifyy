import { Link, Outlet } from 'react-router-dom';
import { Logo } from '@/components/ui/Logo';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { ACTION_IMAGE } from '@/utils/sportImages';

/** Sign in, register and password pages: the form on the left, a match photo on the right (wide screens). */
export function AuthLayout() {
  return (
    <div className="grid min-h-screen app-canvas lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <Link to="/" className="flex items-center">
            <Logo size={34} tagline />
            <span className="sr-only"> home</span>
          </Link>
          <ThemeToggle />
        </header>
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <div className="animate-fade-up rounded-3xl border border-border bg-surface p-7 shadow-[var(--card-shadow),0_30px_60px_-36px_rgb(31_18_7/0.35)] sm:p-8">
            <Outlet />
          </div>
        </main>
        <footer className="text-center text-xs text-text-faint lg:text-left">Find. Play. Compete.</footer>
      </div>

      <aside aria-hidden="true" className="relative m-3 hidden overflow-hidden rounded-[28px] bg-pitch-deep lg:block">
        <img src={ACTION_IMAGE} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/10" />
        <div className="absolute bottom-0 left-0 right-0 p-10 xl:p-14">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#f08a55]">
            <span className="h-px w-8 bg-current" /> Matchday, every day
          </p>
          <p className="display mt-4 text-6xl text-white xl:text-7xl">
            Your court.
            <br />
            Your crew.
            <br />
            <span className="text-[#f08a55]">Your game.</span>
          </p>
          <div className="mt-8 grid max-w-md grid-cols-3 gap-3 text-white">
            {[
              ['Futsal', 'to padel'],
              ['Book', 'in a minute'],
              ['Pay', 'the venue directly'],
            ].map(([a, b]) => (
              <div key={a} className="rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-white/15 backdrop-blur">
                <p className="font-display text-lg font-semibold uppercase">{a}</p>
                <p className="text-xs text-white/70">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
