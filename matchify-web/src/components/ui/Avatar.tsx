import { useState } from 'react';
import { getInitials } from '@/utils/formatters';
import { mediaUrl } from '@/utils/media';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const sizes: Record<AvatarSize, string> = {
  xs: 'h-8 w-8 text-xs font-semibold',
  sm: 'h-9 w-9 text-xs font-semibold',
  md: 'h-12 w-12 font-display text-base font-bold',
  lg: 'h-16 w-16 font-display text-xl font-bold',
  xl: 'h-24 w-24 font-display text-3xl font-bold sm:h-28 sm:w-28',
};

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  className?: string;
}

/** A person's photo, or their initials when they have none or it doesn't load. The name is always written beside it. */
export function Avatar({ name, src, size = 'sm', className = '' }: AvatarProps) {
  const url = mediaUrl(src);
  // The address that failed, so a new photo is tried again.
  const [failed, setFailed] = useState<string | null>(null);
  const box = ['flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface text-text', sizes[size], className].join(' ');
  if (url && failed !== url) {
    return (
      <span className={box} aria-hidden="true">
        <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(url)} className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span className={box} aria-hidden="true">
      {getInitials(name)}
    </span>
  );
}
