export type AdvertStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

/** What players see. */
export interface PublicAdvert {
  id: string;
  title: string;
  body: string;
  imageUrl?: string;
  facilityId?: string;
  facilityName?: string;
  /** An https address outside Matchify. */
  linkUrl?: string;
}

/** What its author and admins see. */
export interface Advert extends PublicAdvert {
  authorId: string;
  authorName: string;
  startsOn: string; // YYYY-MM-DD
  endsOn: string;
  status: AdvertStatus;
  /** Why an admin rejected it or took it down. */
  reason?: string;
  /** Being shown to players right now. */
  running: boolean;
  ended: boolean;
  createdAt: string;
}

export interface AdvertInput {
  title: string;
  body: string;
  facilityId: string | null;
  linkUrl: string | null;
  startsOn: string;
  endsOn: string;
  /** A data URL to set a new picture, null to remove it, undefined to keep it. */
  image?: string | null;
}

export interface AdminAdvertList {
  data: Advert[];
  pendingCount: number;
}
