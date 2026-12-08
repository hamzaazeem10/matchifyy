import { Star } from 'lucide-react';

/** Read-only star rating. The text label means the rating never relies on colour or shape alone. */
export function StarRating({ rating, size = 14, className = '' }: { rating: number; size?: number; className?: string }) {
  const filled = Math.round(rating);
  return (
    <span className={['inline-flex items-center gap-0.5 text-warning', className].join(' ')} role="img" aria-label={`Rated ${rating.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} fill={i <= filled ? 'currentColor' : 'none'} className={i <= filled ? '' : 'text-border-strong'} aria-hidden="true" />
      ))}
    </span>
  );
}
