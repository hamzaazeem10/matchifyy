import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';

const links = [
  { label: 'Features', href: '#features' },
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Sports', href: '#sports' },
  { label: 'Facilities', href: '#facilities' },
];

export function LandingNav() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-ink/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Link to="/" className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-md bg-brand text-sm font-bold text-ink">M</span>
          <span className="font-display text-lg font-bold tracking-tight text-text">
            Matchify<span className="sr-only"> home</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-7 md:flex" aria-label="Page sections">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="text-sm text-text-muted transition-colors hover:text-text">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          {user ? (
            <Link to="/dashboard" className="inline-flex h-9 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-dim">
              Open dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="inline-flex h-9 items-center rounded-lg px-4 text-sm text-text-muted hover:text-text">
                Sign in
              </Link>
              <Link to="/register" className="inline-flex h-9 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-dim">
                Get started
              </Link>
            </>
          )}
        </div>

        <button
          onClick={() => setOpen((o) => !o)}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:bg-surface-raised md:hidden"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
        >
          {open ? <X size={19} /> : <Menu size={19} />}
        </button>
      </div>

      {open && (
        <div className="animate-fade-up border-t border-border bg-ink px-5 py-4 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Page sections">
            {links.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-2.5 text-sm text-text-muted hover:bg-surface-raised hover:text-text">
                {l.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 flex gap-2">
            {user ? (
              <Link to="/dashboard" className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-brand text-sm font-semibold text-ink">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-border text-sm text-text">
                  Sign in
                </Link>
                <Link to="/register" className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-brand text-sm font-semibold text-ink">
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
