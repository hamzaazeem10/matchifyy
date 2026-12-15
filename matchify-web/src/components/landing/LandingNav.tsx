import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Menu, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { Logo } from '@/components/ui/Logo';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

const links = [
  { label: 'Features', href: '#features' },
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Sports', href: '#sports' },
  { label: 'Facilities', href: '#facilities' },
];

/** A floating bar over the hero photo; it gains a shadow once the page scrolls. */
export function LandingNav() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-5">
      <div
        className={[
          'mx-auto flex h-16 max-w-6xl items-center justify-between rounded-full border bg-surface pl-4 pr-2 transition-shadow duration-300 sm:pl-5',
          scrolled ? 'border-border shadow-[0_10px_30px_-12px_rgba(11,13,7,0.35)]' : 'border-transparent',
        ].join(' ')}
      >
        <Link to="/" className="flex items-center">
          <Logo size={32} />
          <span className="sr-only"> home</span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex" aria-label="Page sections">
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="rounded-full px-3.5 py-2 text-sm font-medium text-text-muted transition-colors hover:bg-surface-raised hover:text-text"
            >
              {l.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-1.5 md:flex">
          <ThemeToggle />
          {user ? (
            <Link to="/dashboard" className="inline-flex h-11 items-center gap-2 rounded-full bg-brand pl-5 pr-4 text-sm font-semibold text-on-brand hover:bg-brand-dim">
              Open dashboard <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <>
              {/* Admins sign in with the same form; this opens it labelled for them. */}
              <Link
                to="/login?admin=1"
                className="inline-flex h-11 items-center gap-1.5 rounded-full border border-border-strong px-4 text-sm font-semibold text-text transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
              >
                <ShieldCheck size={15} aria-hidden="true" /> Admin login
              </Link>
              <Link to="/login" className="inline-flex h-11 items-center rounded-full px-4 text-sm font-medium text-text hover:bg-surface-raised">
                Sign in
              </Link>
              <Link to="/register" className="inline-flex h-11 items-center gap-2 rounded-full bg-selected pl-5 pr-4 text-sm font-semibold text-on-selected shadow-[var(--brand-glow)] hover:bg-brand-dim hover:text-on-brand dark:hover:bg-brand">
                Get started <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 md:hidden">
          <ThemeToggle />
          <button
            onClick={() => setOpen((o) => !o)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-text hover:bg-surface-raised"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
          >
            {open ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {open && (
        <div className="animate-fade-up mx-auto mt-2 max-w-6xl rounded-3xl border border-border bg-surface px-4 py-4 shadow-xl md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Page sections">
            {links.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-xl px-3 py-2.5 text-sm font-medium text-text-muted hover:bg-surface-raised hover:text-text">
                {l.label}
              </a>
            ))}
          </nav>
          {!user && (
            <Link
              to="/login?admin=1"
              onClick={() => setOpen(false)}
              className="mt-3 flex h-11 items-center justify-center gap-2 rounded-full border border-border-strong text-sm font-semibold text-text hover:border-brand hover:bg-brand-soft hover:text-brand"
            >
              <ShieldCheck size={15} aria-hidden="true" /> Admin login
            </Link>
          )}
          <div className="mt-3 flex gap-2">
            {user ? (
              <Link to="/dashboard" className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-brand text-sm font-semibold text-on-brand">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-border text-sm font-medium text-text">
                  Sign in
                </Link>
                <Link to="/register" className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-brand text-sm font-semibold text-on-brand">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
