import { api, ApiRequestError, isLive, mockDelay } from './api';
import { groundService } from './groundService';
import { notificationService } from './notificationService';
import { notifyUser } from './people';
import { isFacilityVisible } from '@/data/moderation';
import { formatDateLabel } from '@/utils/formatters';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AdminAdvertList, Advert, AdvertInput, AdvertStatus, AuthUser, PublicAdvert } from '@/types';

/*
 * Advert posts: venue owners write them, an admin approves them, and players see the approved ones between their two
 * dates, always labelled as an advert. The API enforces every rule here (src/adverts/routes.ts).
 */

export const MAX_OPEN_ADVERTS = 5;
export const MAX_ADVERT_DAYS = 60;
export const MIN_ADVERT_REASON = 10;
export const MAX_ADVERT_IMAGE_BYTES = 1024 * 1024;

const advertsMock = () => !isLive('community');

export const advertDates = (a: Pick<Advert, 'startsOn' | 'endsOn'>) => (a.startsOn === a.endsOn ? formatDateLabel(a.startsOn) : `${formatDateLabel(a.startsOn)} to ${formatDateLabel(a.endsOn)}`);

export type AdvertErrors = Partial<Record<'title' | 'body' | 'facilityId' | 'linkUrl' | 'startsOn' | 'endsOn', string>>;

/** The same checks the server makes, so mistakes show next to the field. `keepStart`: the start of an advert being edited. */
export function advertProblems(a: AdvertInput, opts: { needsFacility: boolean; keepStart?: string }): AdvertErrors {
  const e: AdvertErrors = {};
  const today = todayISO();
  if (a.title.trim().length < 5) e.title = 'Give the advert a title of at least 5 characters.';
  else if (a.title.trim().length > 80) e.title = 'Keep the title under 80 characters.';
  if (a.body.trim().length < 15) e.body = 'Say a little more (at least 15 characters).';
  else if (a.body.trim().length > 400) e.body = 'Keep the text under 400 characters.';
  if (opts.needsFacility && !a.facilityId) e.facilityId = 'Choose which of your facilities this is about.';
  if (a.linkUrl?.trim()) {
    let ok = false;
    try {
      const u = new URL(a.linkUrl.trim());
      ok = u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password;
    } catch {
      ok = false;
    }
    if (!ok) e.linkUrl = 'Enter a full web address that starts with https://';
  }
  if (!a.startsOn) e.startsOn = 'Choose the first day.';
  else if (a.startsOn < today && a.startsOn !== opts.keepStart) e.startsOn = 'The first day can’t be in the past.';
  if (!a.endsOn) e.endsOn = 'Choose the last day.';
  else if (a.startsOn && a.endsOn < a.startsOn) e.endsOn = 'The last day must be on or after the first day.';
  else if (a.endsOn < today) e.endsOn = 'The last day can’t be in the past.';
  else if (a.startsOn && a.endsOn > addDaysISO(a.startsOn, MAX_ADVERT_DAYS - 1)) e.endsOn = `An advert can run for at most ${MAX_ADVERT_DAYS} days.`;
  return e;
}

// ------------------------------------------------------------------ demo store
interface Stored {
  id: string;
  authorId: string;
  authorName: string;
  facilityId: string | null;
  title: string;
  body: string;
  image?: string;
  linkUrl?: string;
  startsOn: string;
  endsOn: string;
  status: AdvertStatus;
  reason?: string;
  createdAt: string;
}

let store: Stored[] | null = null;
function data(): Stored[] {
  if (!store) {
    const today = todayISO();
    const mine = groundService.getSnapshot().filter((g) => g.status === 'active' && isFacilityVisible(g.id));
    const [a, b] = [mine[0], mine[1] ?? mine[0]];
    const owner = { authorId: a?.owner_id ?? 'usr_owner_01', authorName: 'Hamza Azeem' };
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    store = [
      { id: 'ad_001', ...owner, facilityId: a?.id ?? null, title: 'Student mornings: 20% off', body: 'Show your university card at the desk and pay 20% less on every weekday slot before noon.', image: '/images/sports/futsal.jpg', startsOn: addDaysISO(today, -3), endsOn: addDaysISO(today, 18), status: 'approved', createdAt: ago(5) },
      { id: 'ad_002', ...owner, facilityId: b?.id ?? null, title: 'Free badminton coaching on Sundays', body: 'Bring a friend and join our coach for a free one-hour beginners’ session, every Sunday at 10 AM.', image: '/images/sports/badminton.jpg', startsOn: addDaysISO(today, -1), endsOn: addDaysISO(today, 27), status: 'approved', createdAt: ago(3) },
      { id: 'ad_003', ...owner, facilityId: a?.id ?? null, title: 'New floodlights are in', body: 'Our outdoor court now has full floodlights, so you can play until 11 PM all week.', startsOn: addDaysISO(today, 1), endsOn: addDaysISO(today, 14), status: 'pending', createdAt: ago(1) },
    ];
  }
  return store;
}

const facilityName = (id: string | null) => (id ? groundService.getSnapshot().find((g) => g.id === id)?.name : undefined);
const isRunning = (a: Stored) => a.status === 'approved' && a.startsOn <= todayISO() && a.endsOn >= todayISO() && (!a.facilityId || isFacilityVisible(a.facilityId));

const toPublic = (a: Stored): PublicAdvert => ({ id: a.id, title: a.title, body: a.body, imageUrl: a.image, facilityId: a.facilityId ?? undefined, facilityName: facilityName(a.facilityId), linkUrl: a.linkUrl });
const toFull = (a: Stored): Advert => ({
  ...toPublic(a), authorId: a.authorId, authorName: a.authorName, startsOn: a.startsOn, endsOn: a.endsOn, status: a.status, reason: a.reason, running: isRunning(a), ended: a.endsOn < todayISO(), createdAt: a.createdAt,
});

function requireAuthor(user: AuthUser) {
  if (user.role !== 'ground_owner' && user.role !== 'admin') throw new ApiRequestError('Only facility owners can post adverts.', 403);
}
function own(user: AuthUser, id: string): Stored {
  const a = data().find((x) => x.id === id && x.authorId === user.id);
  if (!a) throw new ApiRequestError('That advert no longer exists.', 404);
  if (a.status === 'withdrawn') throw new ApiRequestError('This advert was withdrawn. Create a new one instead.', 409);
  return a;
}
function check(user: AuthUser, input: AdvertInput, keepStart?: string) {
  const first = Object.values(advertProblems(input, { needsFacility: user.role !== 'admin', keepStart }))[0];
  if (first) throw new ApiRequestError(first, 400);
  if (!input.facilityId) return;
  const g = groundService.getSnapshot().find((x) => x.id === input.facilityId);
  if (!g || (user.role !== 'admin' && g.owner_id !== user.id)) throw new ApiRequestError('Facility not found.', 404);
  if (!isFacilityVisible(g.id)) throw new ApiRequestError('This facility is still waiting for approval, so it can’t be advertised yet.', 409);
}
const toReview = (title: string, message: string) => notificationService.push('admin', { category: 'system', title, message, actionPath: '/admin/adverts' });

const body = (a: AdvertInput) => ({ title: a.title.trim(), body: a.body.trim(), facilityId: a.facilityId, linkUrl: a.linkUrl?.trim() || null, startsOn: a.startsOn, endsOn: a.endsOn, ...(a.image !== undefined ? { image: a.image } : {}) });

export const advertService = {
  /** What to show players now. */
  async active(): Promise<PublicAdvert[]> {
    if (advertsMock()) return mockDelay(data().filter(isRunning).map(toPublic), 200);
    return api.get<PublicAdvert[]>('/adverts/active');
  },

  async mine(user: AuthUser): Promise<Advert[]> {
    if (advertsMock()) return mockDelay(data().filter((a) => a.authorId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toFull), 300);
    return api.get<Advert[]>('/adverts/mine');
  },

  async create(user: AuthUser, input: AdvertInput): Promise<Advert> {
    if (advertsMock()) {
      requireAuthor(user);
      check(user, input);
      const open = data().filter((a) => a.authorId === user.id && (a.status === 'pending' || a.status === 'approved') && a.endsOn >= todayISO()).length;
      if (user.role !== 'admin' && open >= MAX_OPEN_ADVERTS) throw new ApiRequestError(`You can have ${MAX_OPEN_ADVERTS} adverts waiting or running at once. Withdraw one first.`, 422);
      const b = body(input);
      const a: Stored = { id: `ad_new_${Math.random().toString(36).slice(2, 8)}`, authorId: user.id, authorName: user.full_name, ...b, linkUrl: b.linkUrl ?? undefined, image: input.image ?? undefined, status: user.role === 'admin' ? 'approved' : 'pending', createdAt: new Date().toISOString() };
      data().push(a);
      if (user.role !== 'admin') toReview('Advert to review', `“${a.title}” is waiting for your approval.`);
      return mockDelay(toFull(a), 450);
    }
    return api.post<Advert>('/adverts', body(input));
  },

  /** An owner's edit goes back for approval, whatever the advert's status was. */
  async update(user: AuthUser, id: string, input: AdvertInput): Promise<Advert> {
    if (advertsMock()) {
      const a = own(user, id);
      check(user, input, a.startsOn);
      const b = body(input);
      const wasPending = a.status === 'pending';
      Object.assign(a, { title: b.title, body: b.body, facilityId: b.facilityId, linkUrl: b.linkUrl ?? undefined, startsOn: b.startsOn, endsOn: b.endsOn, status: user.role === 'admin' ? 'approved' : 'pending', reason: undefined });
      if (input.image !== undefined) a.image = input.image ?? undefined;
      if (user.role !== 'admin' && !wasPending) toReview('Advert to review', `“${a.title}” was changed and needs your approval again.`);
      return mockDelay(toFull(a), 450);
    }
    return api.put<Advert>(`/adverts/${id}`, body(input));
  },

  async withdraw(user: AuthUser, id: string): Promise<Advert> {
    if (advertsMock()) {
      const a = own(user, id);
      a.status = 'withdrawn';
      return mockDelay(toFull(a), 350);
    }
    return api.patch<Advert>(`/adverts/${id}/withdraw`, {});
  },

  async adminList(admin: AuthUser, status: 'pending' | 'running' | 'all'): Promise<AdminAdvertList> {
    if (advertsMock()) {
      if (admin.role !== 'admin') throw new ApiRequestError('Only admins can review adverts.', 403);
      const rows = data()
        .filter((a) => (status === 'all' ? true : status === 'pending' ? a.status === 'pending' : isRunning(a)))
        .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || (a.status === 'pending' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
      return mockDelay({ data: rows.map(toFull), pendingCount: data().filter((a) => a.status === 'pending').length }, 300);
    }
    return api.get<AdminAdvertList>('/admin/adverts', { params: { status } });
  },

  /** Approve or reject one that's waiting; rejecting one that's running takes it down. */
  async review(admin: AuthUser, id: string, decision: 'approved' | 'rejected', reason = ''): Promise<Advert> {
    if (advertsMock()) {
      if (admin.role !== 'admin') throw new ApiRequestError('Only admins can review adverts.', 403);
      const a = data().find((x) => x.id === id);
      if (!a) throw new ApiRequestError('That advert no longer exists.', 404);
      if (decision === 'rejected' && reason.trim().length < MIN_ADVERT_REASON) throw new ApiRequestError(`Tell the owner why (at least ${MIN_ADVERT_REASON} characters).`, 400);
      if (a.status === 'withdrawn') throw new ApiRequestError('The owner withdrew this advert.', 409);
      if (decision === 'approved' && a.status !== 'pending') throw new ApiRequestError('This advert isn’t waiting for approval.', 409);
      if (decision === 'approved' && a.endsOn < todayISO()) throw new ApiRequestError('This advert’s dates have passed. Reject it so the owner can choose new ones.', 409);
      if (decision === 'rejected' && a.status === 'rejected') throw new ApiRequestError('This advert was already rejected.', 409);
      const wasRunning = a.status === 'approved';
      a.status = decision;
      a.reason = decision === 'rejected' ? reason.trim() : undefined;
      if (decision === 'approved') notifyUser(a.authorId, 'system', 'Advert approved', `“${a.title}” is approved. Players see it on the dates you chose.`, '/adverts');
      else notifyUser(a.authorId, 'system', wasRunning ? 'Advert taken down' : 'Advert not approved', `“${a.title}”: ${reason.trim()} Edit it to send it for approval again.`, '/adverts');
      return mockDelay(toFull(a), 400);
    }
    return api.patch<Advert>(`/admin/adverts/${id}/review`, { decision, reason });
  },
};
