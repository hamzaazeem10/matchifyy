import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { Paginated } from './types';

/*
 * The website pages the app gained on 15 Dec 2026, so both have the same features: events, adverts, scorers, support
 * tickets, reports, discovered places, the player directory, and the admin AI, policies and admin-account pages.
 * Every route is the website's (matchify-web/src/services), and the API checks every rule and role.
 */

const id = (value: string) => encodeURIComponent(value);

// ------------------------------------------------------------------ events (players)
export interface UpcomingEvent {
  id: string;
  kind: 'tournament' | 'match';
  title: string;
  sportId: string;
  sportName: string;
  facilityId: string;
  facilityName: string;
  area: string;
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  state: 'open' | 'closed' | 'in_progress';
  filled: number;
  capacity: number;
  mine: boolean;
  path: string;
}
export const useUpcomingEvents = (kind: 'all' | 'tournament' | 'match', sportId: string, days: number) =>
  useQuery({
    queryKey: ['events', kind, sportId, days],
    queryFn: ({ signal }) => api.get<UpcomingEvent[]>('/events/upcoming', { params: { kind, days, ...(sportId !== 'all' ? { sportId } : {}) }, signal }),
    placeholderData: keepPreviousData,
  });

// ------------------------------------------------------------------ adverts
export type AdvertStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export interface PublicAdvert {
  id: string;
  title: string;
  body: string;
  imageUrl?: string;
  facilityId?: string;
  facilityName?: string;
  linkUrl?: string;
}
export interface Advert extends PublicAdvert {
  authorId: string;
  authorName: string;
  startsOn: string;
  endsOn: string;
  status: AdvertStatus;
  reason?: string;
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
}
export const MAX_ADVERT_DAYS = 60;
export const MIN_ADVERT_REASON = 10;

/** The API's own checks, so a mistake shows next to its field (matchify-web advertProblems). */
export function advertProblems(a: AdvertInput, today: string, opts: { needsFacility: boolean; keepStart?: string }) {
  const e: Partial<Record<keyof AdvertInput, string>> = {};
  if (a.title.trim().length < 5) e.title = 'Give the advert a title of at least 5 characters.';
  else if (a.title.trim().length > 80) e.title = 'Keep the title under 80 characters.';
  if (a.body.trim().length < 15) e.body = 'Say a little more (at least 15 characters).';
  else if (a.body.trim().length > 400) e.body = 'Keep the text under 400 characters.';
  if (opts.needsFacility && !a.facilityId) e.facilityId = 'Choose which of your facilities this is about.';
  if (a.linkUrl?.trim() && !/^https:\/\/[^\s/@:]+\.[^\s/@:]+(\/\S*)?$/i.test(a.linkUrl.trim())) e.linkUrl = 'Enter a full web address that starts with https://';
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(a.startsOn)) e.startsOn = 'Enter the first day as YYYY-MM-DD.';
  else if (a.startsOn < today && a.startsOn !== opts.keepStart) e.startsOn = 'The first day can’t be in the past.';
  if (!date.test(a.endsOn)) e.endsOn = 'Enter the last day as YYYY-MM-DD.';
  else if (date.test(a.startsOn) && a.endsOn < a.startsOn) e.endsOn = 'The last day must be on or after the first day.';
  else if (a.endsOn < today) e.endsOn = 'The last day can’t be in the past.';
  else if (date.test(a.startsOn) && (Date.parse(a.endsOn) - Date.parse(a.startsOn)) / 86_400_000 > MAX_ADVERT_DAYS - 1) e.endsOn = `An advert can run for at most ${MAX_ADVERT_DAYS} days.`;
  return e;
}

const advertBody = (a: AdvertInput) => ({ title: a.title.trim(), body: a.body.trim(), facilityId: a.facilityId, linkUrl: a.linkUrl?.trim() || null, startsOn: a.startsOn, endsOn: a.endsOn });

export const useActiveAdverts = () => useQuery({ queryKey: ['adverts', 'active'], queryFn: ({ signal }) => api.get<PublicAdvert[]>('/adverts/active', { signal }), staleTime: 5 * 60_000 });
export const useMyAdverts = () => useQuery({ queryKey: ['adverts', 'mine'], queryFn: ({ signal }) => api.get<Advert[]>('/adverts/mine', { signal }) });
export const useAdminAdverts = (status: 'pending' | 'running' | 'all') =>
  useQuery({
    queryKey: ['adverts', 'admin', status],
    queryFn: ({ signal }) => api.get<{ data: Advert[]; pendingCount: number }>('/admin/adverts', { params: { status }, signal }),
    placeholderData: keepPreviousData,
  });

function useAdvertChange<V>(fn: (v: V) => Promise<Advert>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void client.invalidateQueries({ queryKey: ['adverts'] }) });
}
export const useSaveAdvert = () =>
  useAdvertChange(({ advertId, input }: { advertId?: string; input: AdvertInput }) =>
    advertId ? api.put<Advert>(`/adverts/${id(advertId)}`, advertBody(input)) : api.post<Advert>('/adverts', advertBody(input)),
  );
export const useWithdrawAdvert = () => useAdvertChange((advertId: string) => api.patch<Advert>(`/adverts/${id(advertId)}/withdraw`, {}));
export const useReviewAdvert = () =>
  useAdvertChange(({ advertId, decision, reason }: { advertId: string; decision: 'approved' | 'rejected'; reason?: string }) =>
    api.patch<Advert>(`/admin/adverts/${id(advertId)}/review`, { decision, reason: reason ?? '' }),
  );

// ------------------------------------------------------------------ scorers (migration 026)
export interface ScoreResult {
  teamA: string;
  teamB: string;
  scoreA: number;
  scoreB: number;
  notes: string;
  recordedBy: string;
  recordedAt: string;
}
export interface ScorecardView {
  scorer: { id: string; name: string } | null;
  scorerStatus: 'requested' | 'accepted' | 'declined' | null;
  result: ScoreResult | null;
}
export interface ScoringItem {
  bookingId: string;
  reference: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  date: string;
  startTime: string;
  endTime: string;
  bookedBy: string;
  started: boolean;
  confirmed: boolean;
  scorecard: ScorecardView;
}
export interface ScoreInput {
  teamA: string;
  teamB: string;
  scoreA: number;
  scoreB: number;
  notes?: string;
}

/** The API's checks for a score, so a form can say what's wrong before sending. */
export function scoreProblems(input: { teamA: string; teamB: string; scoreA: string; scoreB: string; notes: string }) {
  const out: Partial<Record<'teamA' | 'teamB' | 'scoreA' | 'scoreB' | 'notes', string>> = {};
  if (!input.teamA.trim()) out.teamA = 'Name the first side.';
  else if (input.teamA.trim().length > 60) out.teamA = 'At most 60 characters.';
  if (!input.teamB.trim()) out.teamB = 'Name the second side.';
  else if (input.teamB.trim().length > 60) out.teamB = 'At most 60 characters.';
  else if (input.teamA.trim().toLowerCase() === input.teamB.trim().toLowerCase()) out.teamB = 'Give the two sides different names.';
  for (const k of ['scoreA', 'scoreB'] as const) {
    const v = input[k].trim();
    if (!/^\d+$/.test(v)) out[k] = 'Enter a whole number, 0 or more.';
    else if (Number(v) > 9999) out[k] = 'That score is too high.';
  }
  if (input.notes.length > 500) out.notes = 'At most 500 characters.';
  return out;
}

export const useScoringRequests = () => useQuery({ queryKey: ['scoring'], queryFn: ({ signal }) => api.get<ScoringItem[]>('/scoring', { signal }) });

function useScoreChange<V>(fn: (v: V) => Promise<ScorecardView>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['scoring'] });
      void client.invalidateQueries({ queryKey: ['scorecard'] });
    },
  });
}
export const useAskScorer = () => useScoreChange(({ bookingId, scorerId }: { bookingId: string; scorerId: string }) => api.put<ScorecardView>(`/bookings/${id(bookingId)}/scorer`, { scorerId }));
export const useRemoveScorer = () => useScoreChange((bookingId: string) => api.delete<ScorecardView>(`/bookings/${id(bookingId)}/scorer`));
export const useAnswerScoring = () =>
  useScoreChange(({ bookingId, accept }: { bookingId: string; accept: boolean }) => api.post<ScorecardView>(`/bookings/${id(bookingId)}/scorer/answer`, { accept }));
export const useRecordScore = () =>
  useScoreChange(({ bookingId, input }: { bookingId: string; input: ScoreInput }) => api.put<ScorecardView>(`/bookings/${id(bookingId)}/score`, { ...input, notes: input.notes ?? '' }));

// ------------------------------------------------------------------ player directory
export interface DirectoryPlayer {
  id: string;
  name: string;
  photoUrl?: string;
  bio?: string;
  isCaptain: boolean;
  sports: { sportId: string; sportName: string; level: string }[];
  matchesPlayed: number;
  rating: number | null;
  reviewsCount: number;
}
export type DirectoryResult = Paginated<DirectoryPlayer> & { sports: { sportId: string; sportName: string; players: number }[] };
export const usePlayerDirectory = (search: string, sportId: string, level: string, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['players', 'directory', search, sportId, level],
    queryFn: ({ pageParam, signal }) =>
      api.get<DirectoryResult>('/players', {
        params: { page: pageParam, pageSize: 20, ...(search ? { search } : {}), ...(sportId !== 'all' ? { sportId } : {}), ...(level !== 'all' ? { level } : {}) },
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    enabled,
  });

// ------------------------------------------------------------------ support tickets
export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type TicketCategory = 'booking' | 'payment' | 'account' | 'owner' | 'player' | 'technical' | 'safety' | 'other';
export const ticketCategories: Record<TicketCategory, string> = {
  booking: 'A booking',
  payment: 'A payment or refund',
  account: 'My account',
  owner: 'A venue or its owner',
  player: 'Another player',
  technical: 'Something not working',
  safety: 'Safety',
  other: 'Something else',
};
export const ticketStatusLabels: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
export const priorityTone = { low: 'neutral', medium: 'info', high: 'warning', critical: 'danger' } as const;
export interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  category: string;
  status: TicketStatus;
  priority: 'low' | 'medium' | 'high' | 'critical';
  escalated?: boolean;
  bookingId?: string;
  resolutionNote?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  user?: { id: string; name: string; email: string };
  transcript?: { id: string; sender: 'user' | 'assistant'; text: string }[];
}
export const useTickets = (status: TicketStatus | 'all') =>
  useQuery({ queryKey: ['tickets', status], queryFn: ({ signal }) => api.get<SupportTicket[]>('/support/tickets', { params: { status }, signal }), placeholderData: keepPreviousData });
export const useTicket = (ticketId: string) => useQuery({ queryKey: ['ticket', ticketId], queryFn: ({ signal }) => api.get<SupportTicket>(`/support/tickets/${id(ticketId)}`, { signal }) });

function useTicketChange<V, R>(fn: (v: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['tickets'] });
      void client.invalidateQueries({ queryKey: ['ticket'] });
    },
  });
}
export const useCreateTicket = () =>
  useTicketChange((input: { category: TicketCategory; subject: string; description: string }) => api.post<{ id: string; priority: string }>('/support/tickets', input));
export const useUpdateTicket = () =>
  useTicketChange(({ ticketId, status, note }: { ticketId: string; status: TicketStatus; note?: string }) =>
    api.patch<SupportTicket>(`/support/tickets/${id(ticketId)}`, { status, note: note || undefined }),
  );

// ------------------------------------------------------------------ reports (owners and admins)
export type ReportType = 'bookings' | 'revenue' | 'tournaments' | 'users' | 'analytics';
export interface ReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
  kind?: 'money' | 'number' | 'percent' | 'text';
  csvOnly?: boolean;
}
export interface Report {
  title: string;
  subtitle: string;
  generatedAt: string;
  summary: { label: string; value: string }[];
  sections: { title: string; columns: ReportColumn[]; rows: Record<string, string | number | null>[]; note?: string }[];
}
export interface ReportQuery {
  type: ReportType;
  from: string;
  to: string;
  facilityId?: string;
  sportId?: string;
}
export const reportParams = (q: ReportQuery) => ({ from: q.from, to: q.to, ...(q.facilityId ? { ground_id: q.facilityId } : {}), ...(q.sportId ? { sport_id: q.sportId } : {}) });
export const useReport = (q: ReportQuery | null) =>
  useQuery({
    queryKey: ['report', q],
    queryFn: ({ signal }) => api.get<Report>(`/reports/${q!.type}`, { params: reportParams(q!), signal }),
    enabled: q !== null,
    retry: false,
  });

// ------------------------------------------------------------------ discovered places (OpenStreetMap)
export type DiscoveredCity = 'Islamabad' | 'Rawalpindi';
export type Verification = 'verified' | 'partially_verified' | 'unverified';
export interface DiscoveredSummary {
  id: string;
  name: string;
  city: DiscoveredCity;
  area: string | null;
  facilityType: string;
  sports: string[];
  verification: Verification;
  latitude: number;
  longitude: number;
  courtsCount: number;
  registeredVenue: { id: string; name: string } | null;
  possibleVenue: { id: string; name: string; metres: number } | null;
}
export interface DiscoveredDetail extends DiscoveredSummary {
  address: string | null;
  indoor: boolean | null;
  surface: string | null;
  amenities: string[];
  courts: { name: string | null; sports: string[]; surface: string | null; floodlit: boolean | null }[];
  phone: string | null;
  website: string | null;
  access: string | null;
  verificationNotes: string[];
  sources: { source: string; id: string; url: string; retrievedOn: string; licence: string }[];
  attribution: string;
}
export type DiscoveredResult = Paginated<DiscoveredSummary> & {
  facets: { cities: Record<DiscoveredCity, number>; verification: Record<Verification, number>; sports: { name: string; count: number }[] };
  attribution: string;
};
export const verificationLabels: Record<Verification, string> = { verified: 'Verified', partially_verified: 'Partly verified', unverified: 'Unverified' };
export const useDiscovered = (q: { city: DiscoveredCity | 'all'; sport: string; search: string }) =>
  useInfiniteQuery({
    queryKey: ['discovered', q],
    queryFn: ({ pageParam, signal }) =>
      api.get<DiscoveredResult>('/discovered-facilities', {
        params: { page: pageParam, page_size: 20, ...(q.city !== 'all' ? { city: q.city } : {}), ...(q.sport !== 'all' ? { sport: q.sport } : {}), ...(q.search ? { q: q.search } : {}) },
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });
export const useDiscoveredPlace = (placeId: string) =>
  useQuery({ queryKey: ['discovered', 'one', placeId], queryFn: ({ signal }) => api.get<DiscoveredDetail>(`/discovered-facilities/${id(placeId)}`, { signal }) });

// ------------------------------------------------------------------ admin: AI, policies, admin accounts
export interface ModelVersion {
  model: string;
  version: string;
  trained_at: string;
  reason: string;
  metrics: { candidate?: Record<string, number | null> | null; live?: Record<string, number | null> };
  promoted: boolean;
  decision: string;
}
export interface AiStatus {
  service: { configured: boolean; reachable: boolean; available: boolean };
  models: Record<string, { live_version: string | null; live: ModelVersion | null; history: ModelVersion[] }> | null;
  retraining: { status: string; started_at?: string; finished_at?: string; seconds?: number; errors?: Record<string, string> } | null;
  data: Record<string, number> | null;
  realDataTarget: Record<string, number> | null;
  llm: boolean;
  llmProviders?: { provider: string; fallback: string; providers: { name: string; model: string; configured: boolean; resting: boolean }[] };
  assistant: { questions: number; scripted: number; llm: number; unsure: number; helpful: number; unhelpful: number; handoffs: number };
  behaviour: { bookings?: number; busiest_hour: number | null; busiest_day: number | null; avg_lead_hours: number | null; noshow_rate: number | null; cancel_rate?: number | null; top_sports?: { sport: string; share: number }[] };
}
export const useAiStatus = () => useQuery({ queryKey: ['ai', 'status'], queryFn: ({ signal }) => api.get<AiStatus>('/ai/status', { signal }), refetchInterval: (q) => (q.state.data?.retraining?.status === 'running' ? 5000 : false) });
export function useRetrain() {
  const client = useQueryClient();
  return useMutation({ mutationFn: (models?: string[]) => api.post('/ai/retrain', { models }), onSuccess: () => void client.invalidateQueries({ queryKey: ['ai', 'status'] }) });
}

export interface PlatformPolicies {
  penalties: { warnAfterNoShows: number; suspendAfterNoShows: number; windowDays: number; suspensionDays: [number, number, number] };
  noShow: { reminderAt: number; ownerAlertAt: number };
}
export interface PoliciesView {
  policies: PlatformPolicies;
  defaults: PlatformPolicies;
  updatedAt: string | null;
  updatedBy: string | null;
}
export const usePolicies = () => useQuery({ queryKey: ['policies'], queryFn: ({ signal }) => api.get<PoliciesView>('/admin/policies', { signal }) });
export function useSavePolicies() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (p: PlatformPolicies | null) => (p ? api.put<PoliciesView>('/admin/policies', p) : api.delete<PoliciesView>('/admin/policies')),
    onSuccess: (view) => client.setQueryData(['policies'], view),
  });
}

export interface AdminAccount {
  id: string;
  fullName: string;
  email: string;
  level: 'main' | 'junior';
  joinedAt: string;
  status: 'active' | 'suspended';
}
export const useAdminAccounts = () => useQuery({ queryKey: ['admin', 'admins'], queryFn: ({ signal }) => api.get<AdminAccount[]>('/admin/admins', { signal }) });
export function useAdminAccountChange() {
  const client = useQueryClient();
  const done = () => void client.invalidateQueries({ queryKey: ['admin', 'admins'] });
  return {
    add: useMutation({ mutationFn: (input: { fullName: string; email: string; password: string }) => api.post<AdminAccount>('/admin/admins', input), onSuccess: done }),
    remove: useMutation({ mutationFn: (adminId: string) => api.delete(`/admin/admins/${id(adminId)}`), onSuccess: done }),
  };
}
