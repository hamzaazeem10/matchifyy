/*
 * The Matchify mark: the red and charcoal emblem (master: docs/brand/matchify-emblem.png, sizes made by
 * docs/brand/generate-logos.py). Dark mode swaps in a copy whose charcoal half is drawn light, so it stays visible.
 */

interface LogoMarkProps {
  size?: number;
  className?: string;
  /** On the sidebar: in light mode the sidebar is the brand colour, so the mark sits on a white disc there. */
  onSidebar?: boolean;
}

export function LogoMark({ size = 30, className = '', onSidebar }: LogoMarkProps) {
  const img = (src: string, theme: string, px: number) => (
    <img src={src} alt="" aria-hidden="true" width={px} height={px} draggable={false} className={['shrink-0 select-none object-contain', theme].join(' ')} />
  );
  if (onSidebar) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className={['inline-flex shrink-0 items-center justify-center rounded-full bg-white dark:bg-transparent', className].join(' ')}
      >
        {img('/brand/logo-mark.png', 'dark:hidden', Math.round(size * 0.78))}
        {img('/brand/logo-mark-dark.png', 'hidden dark:block', size)}
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={['inline-flex shrink-0', className].join(' ')}>
      {img('/brand/logo-mark.png', 'dark:hidden', size)}
      {img('/brand/logo-mark-dark.png', 'hidden dark:block', size)}
    </span>
  );
}

interface LogoProps {
  /** Icon only (collapsed sidebar, tight spaces). */
  compact?: boolean;
  size?: number;
  className?: string;
  tagline?: boolean;
  /** Drawn on the sidebar (white on orange in light mode). */
  onSidebar?: boolean;
}

/** Mark + "MATCHIFY" wordmark in the condensed display face. */
export function Logo({ compact, size = 30, className = '', tagline, onSidebar }: LogoProps) {
  return (
    <span className={['inline-flex items-center gap-2', className].join(' ')}>
      <LogoMark size={size} onSidebar={onSidebar} />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className={['font-display text-[19px] font-bold uppercase tracking-[0.04em]', onSidebar ? 'text-sidebar-logo' : 'text-text'].join(' ')}>
            Match<span className={onSidebar ? 'text-sidebar-active-icon' : 'text-brand'}>ify</span>
          </span>
          {tagline && <span className="mt-0.5 text-[9.5px] font-semibold uppercase tracking-[0.22em] text-text-faint">Find · Play · Compete</span>}
        </span>
      )}
    </span>
  );
}
