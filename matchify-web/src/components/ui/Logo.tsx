/*
 * The Matchify mark: a match ball in kit orange whose seams draw an "M", with the pitch's centre spot below it.
 * Drawn in SVG with theme tokens, so it follows light and dark mode. The same drawing is public/favicon.svg.
 */

interface LogoMarkProps {
  size?: number;
  className?: string;
}

export function LogoMark({ size = 30, className = '' }: LogoMarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={['shrink-0', className].join(' ')}>
      <circle cx="16" cy="16" r="15" className="fill-brand" />
      {/* ball seam arcs */}
      <path d="M3.4 10.5C7.5 12 9.2 15 9 20.5M28.6 10.5C24.5 12 22.8 15 23 20.5" fill="none" strokeWidth="1.3" strokeLinecap="round" className="stroke-on-brand" opacity=".45" />
      {/* the M */}
      <path d="M9.5 21.5V11l6.5 6.6L22.5 11v10.5" fill="none" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" className="stroke-on-brand" />
      {/* centre spot */}
      <circle cx="16" cy="24.6" r="1.7" className="fill-on-brand" />
    </svg>
  );
}

interface LogoProps {
  /** Icon only (collapsed sidebar, tight spaces). */
  compact?: boolean;
  size?: number;
  className?: string;
  tagline?: boolean;
}

/** Mark + "MATCHIFY" wordmark in the condensed display face. */
export function Logo({ compact, size = 30, className = '', tagline }: LogoProps) {
  return (
    <span className={['inline-flex items-center gap-2', className].join(' ')}>
      <LogoMark size={size} />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-[19px] font-bold uppercase tracking-[0.04em] text-text">
            Match<span className="text-brand">ify</span>
          </span>
          {tagline && <span className="mt-0.5 text-[9.5px] font-semibold uppercase tracking-[0.22em] text-text-faint">Find · Play · Compete</span>}
        </span>
      )}
    </span>
  );
}
