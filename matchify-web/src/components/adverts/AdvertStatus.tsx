import { Badge } from '@/components/ui/Badge';
import type { Advert } from '@/types';

/** Where an advert stands, in words. */
export function AdvertStatusBadge({ advert: a }: { advert: Advert }) {
  if (a.status === 'withdrawn') return <Badge>Withdrawn</Badge>;
  if (a.status === 'rejected') return <Badge tone="danger" dot>Not approved</Badge>;
  if (a.ended) return <Badge>Finished</Badge>;
  if (a.status === 'pending') return <Badge tone="warning" dot>Waiting for approval</Badge>;
  return a.running ? <Badge tone="brand" dot>Showing now</Badge> : <Badge tone="info" dot>Approved</Badge>;
}
