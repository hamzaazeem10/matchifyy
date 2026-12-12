import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export interface HeroAction {
  label: string;
  to: string;
  primary?: boolean;
}

interface PageHeroProps {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** A photo from public/images (see utils/sportImages). */
  image: string;
  actions?: HeroAction[];
  /** Extra content on the right (a stat, a next-game card). */
  aside?: ReactNode;
}

/**
 * The photo banner at the top of a dashboard: the same in both themes (white text on a darkened photo), so it reads
 * as the app's "matchday" moment rather than another card.
 */
export function PageHero({ eyebrow, title, subtitle, image, actions = [], aside }: PageHeroProps) {
  return (
    <section className="relative overflow-hidden rounded-3xl bg-pitch-deep">
      <img src={image} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/55 to-black/15" />
      <div className="relative flex flex-col gap-6 p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-xl">
          {eyebrow && (
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#f08a55]">
              <span aria-hidden="true" className="h-px w-8 bg-current" />
              {eyebrow}
            </p>
          )}
          <h1 className="display mt-3 text-4xl text-white sm:text-5xl">{title}</h1>
          {subtitle && <p className="mt-3 text-sm text-white/75 sm:text-base">{subtitle}</p>}
          {actions.length > 0 && (
            <div className="mt-6 flex flex-wrap gap-2.5">
              {actions.map((a) =>
                a.primary ? (
                  <Link
                    key={a.to}
                    to={a.to}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#b4471e] pl-5 pr-4 text-sm font-semibold text-white transition-colors hover:bg-[#933a18] not-dark:bg-brand not-dark:shadow-[var(--brand-glow)] not-dark:hover:bg-brand-dim"
                  >
                    {a.label} <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                ) : (
                  <Link
                    key={a.to}
                    to={a.to}
                    className="inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold text-white ring-1 ring-white/40 transition-colors hover:bg-white hover:text-[#0b0d07]"
                  >
                    {a.label}
                  </Link>
                ),
              )}
            </div>
          )}
        </div>
        {aside}
      </div>
    </section>
  );
}
