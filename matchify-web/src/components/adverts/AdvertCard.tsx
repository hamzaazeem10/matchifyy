import { Link } from 'react-router-dom';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { mediaUrl } from '@/utils/media';
import type { PublicAdvert } from '@/types';

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** One advert as players see it. It always says "Advert", and a link that leaves Matchify names the site it goes to. */
export function AdvertCard({ advert: a, canOpenFacility = true }: { advert: PublicAdvert; canOpenFacility?: boolean }) {
  const image = mediaUrl(a.imageUrl);
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-[var(--card-shadow)] sm:flex-row">
      {image && (
        <div className="h-40 shrink-0 overflow-hidden bg-surface-raised sm:h-auto sm:w-56">
          <img src={image} alt="" className="h-full w-full object-cover" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-5">
        <p className="flex items-center gap-2 text-xs text-text-muted">
          <span className="rounded-full border border-border-strong px-2 py-0.5 font-semibold text-text">Advert</span>
          {a.facilityName && <span className="truncate">{a.facilityName}</span>}
        </p>
        <h3 className="text-lg font-semibold text-text">{a.title}</h3>
        <p className="text-sm leading-relaxed text-text-muted">{a.body}</p>
        <p className="mt-auto flex flex-wrap gap-x-5 gap-y-1 pt-2 text-sm">
          {a.facilityId && canOpenFacility && (
            <Link to={`/discover/${a.facilityId}`} className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
              See the venue <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
          {a.linkUrl && (
            <a href={a.linkUrl} target="_blank" rel="noopener noreferrer nofollow sponsored" className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
              Open {hostOf(a.linkUrl)} <ExternalLink size={13} aria-hidden="true" />
              <span className="sr-only">(opens another website in a new tab)</span>
            </a>
          )}
        </p>
      </div>
    </article>
  );
}
