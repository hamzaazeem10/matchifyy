import { api, ApiRequestError, mockDelay, isLive } from './api';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { groundService } from './groundService';
import { matchService } from './matchService';
import { nameFor, notifyUser } from './people';
import { getMemberSince, profileService } from './profileService';
import { reviewService } from './reviewService';
import { teamService } from './teamService';
import { tournamentService } from './tournamentService';
import { PLAYER_POOL, playerIdFor } from '@/data/bookingsData';
import { mockCredentials } from '@/data/mockCredentials';
import { approvals, suspensions } from '@/data/moderation';
import type {
  AdminAccount,
  AdminFacilityList,
  AdminFacilityRow,
  AdminFacilityQuery,
  AdminOverview,
  AdminReviewList,
  AdminReviewQuery,
  AdminReviewRow,
  AdminUserList,
  AdminUserQuery,
  AdminUserRow,
  AuthUser,
  RoleName,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK. Everything here is computed from the same records every other page uses. Users, suspensions, facility
// approvals and moderation are admin-only in production (`/admin/*`), enforced by the backend; the role check below
// mirrors that. Storage the schema lacks (suspension, approval state) is listed in docs/BACKEND_REQUIREMENTS.md.
// ---------------------------------------------------------------------------

export const DEFAULT_ADMIN_PAGE_SIZE = 10;
export const MIN_REASON_LENGTH = 5;

function requireAdmin(admin: AuthUser, what = 'do that'): void {
  if (admin.role !== 'admin') throw new ApiRequestError(`Only admins can ${what}.`, 403);
}

/** Without a level (demo accounts, an older API) an admin counts as the main admin. */
export const isMainAdmin = (user: AuthUser | null | undefined) => user?.role === 'admin' && user.admin_level !== 'junior';

function requireMainAdmin(admin: AuthUser): void {
  if (!isMainAdmin(admin)) throw new ApiRequestError('Only the main admin can add or remove admins.', 403);
}

/** Demo mode: the seeded admin is the main admin. */
let demoAdmins: AdminAccount[] = [
  { id: 'usr_admin_01', fullName: 'Sibtain Khan', email: 'admin@matchify.app', level: 'main', joinedAt: '2026-01-05T09:00:00.000Z', status: 'active' },
];

function paginate<T>(rows: T[], page = 1, pageSize = DEFAULT_ADMIN_PAGE_SIZE) {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  return { data: rows.slice((current - 1) * pageSize, current * pageSize), page: current, pageSize, total, totalPages };
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');

interface DirectoryUser {
  id: string;
  fullName: string;
  email: string;
  role: RoleName;
}

/** Everyone on the platform: the seeded players, the demo accounts, and anyone who signed up in this session. */
function directory(): DirectoryUser[] {
  const everyone = new Map<string, DirectoryUser>();
  PLAYER_POOL.forEach((name) => {
    const id = playerIdFor(name);
    everyone.set(id, { id, fullName: name, email: `${slug(name)}@example.com`, role: teamService.peekCaptainedTeams(id).length > 0 ? 'team_captain' : 'player' });
  });
  mockCredentials.all().forEach((u) => everyone.set(u.id, { id: u.id, fullName: u.full_name, email: u.email, role: u.role })); // real accounts win
  return [...everyone.values()];
}

const toRow = (u: DirectoryUser): AdminUserRow => {
  const s = suspensions.get(u.id);
  return { ...u, joinedAt: getMemberSince(u.id), status: s ? 'suspended' : 'active', suspension: s && { reason: s.reason, at: s.at } };
};

function facilityRow(id: string) {
  const f = groundService.getSnapshot().find((g) => g.id === id);
  if (!f) throw new ApiRequestError('That facility no longer exists.', 404);
  const approval = approvals.get(id);
  return {
    id: f.id,
    name: f.name,
    ownerId: f.owner_id,
    ownerName: nameFor(f.owner_id) === 'Player' ? 'Facility owner' : nameFor(f.owner_id),
    city: f.city,
    status: f.status,
    approval: approval?.status ?? ('approved' as const),
    approvalReason: approval?.reason,
    submittedAt: approval?.submittedAt ?? f.created_at,
    courtsCount: courtService.getSnapshot().filter((c) => c.ground_id === f.id).length,
    rating: f.rating,
    reviewsCount: f.reviewsCount,
  };
}

export const adminService = {
  async getOverview(admin: AuthUser): Promise<AdminOverview> {
    if (!isLive('reports')) {
      requireAdmin(admin, 'see the platform overview');
      const month = new Date().toISOString().slice(0, 7);
      const thisMonth = bookingService.getSnapshot().filter((b) => b.booking_date.startsWith(month) && b.status !== 'cancelled');
      const [activeMatches, tournaments] = await Promise.all([matchService.list({ scope: 'find', onlyWithSpots: false, pageSize: 1 }, admin), tournamentService.list({ pageSize: 100 }, admin)]);
      const pending = [...approvals.values()].filter((a) => a.status === 'pending').sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));

      return mockDelay(
        {
          stats: {
            totalUsers: directory().length,
            totalFacilities: groundService.getSnapshot().filter((f) => (approvals.get(f.id)?.status ?? 'approved') === 'approved').length,
            bookingsThisMonth: thisMonth.length,
            platformRevenue: thisMonth.filter((b) => b.payment.status === 'paid').reduce((t, b) => t + b.payment.amount, 0),
            activeMatches: activeMatches.total,
            openTournaments: tournaments.data.filter((t) => t.status !== 'completed').length,
          },
          recentUsers: directory()
            .map(toRow)
            .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt))
            .slice(0, 5)
            .map((u) => ({ id: u.id, fullName: u.fullName, email: u.email, role: u.role, joinedAt: u.joinedAt, status: u.status })),
          pendingFacilities: pending.slice(0, 5).map((a) => {
            const f = facilityRow(a.facilityId);
            return { id: f.id, name: f.name, ownerName: f.ownerName, city: f.city, submittedAt: a.submittedAt };
          }),
        },
        450
      );
    }
    return api.get<AdminOverview>('/admin/overview');
  },

  // ---- Admins ------------------------------------------------------------------------------------------
  // The main admin adds and removes junior admins; juniors can only see the list (the API enforces it too).

  async listAdmins(admin: AuthUser): Promise<AdminAccount[]> {
    if (!isLive('reports')) {
      requireAdmin(admin, 'see the admins');
      return mockDelay([...demoAdmins], 250);
    }
    return api.get<AdminAccount[]>('/admin/admins');
  },

  async addAdmin(admin: AuthUser, input: { fullName: string; email: string; password: string }): Promise<AdminAccount> {
    if (!isLive('reports')) {
      requireMainAdmin(admin);
      const email = input.email.trim().toLowerCase();
      if (demoAdmins.some((a) => a.email === email) || directory().some((u) => u.email.toLowerCase() === email)) {
        throw new ApiRequestError('An account with that email already exists.', 409);
      }
      const added: AdminAccount = { id: `usr_admin_${Date.now()}`, fullName: input.fullName.trim(), email, level: 'junior', joinedAt: new Date().toISOString(), status: 'active' };
      demoAdmins = [...demoAdmins, added];
      return mockDelay(added, 300);
    }
    return api.post<AdminAccount>('/admin/admins', input);
  },

  async removeAdmin(admin: AuthUser, id: string): Promise<void> {
    if (!isLive('reports')) {
      requireMainAdmin(admin);
      const target = demoAdmins.find((a) => a.id === id);
      if (!target) throw new ApiRequestError('Admin not found.', 404);
      if (target.level === 'main') throw new ApiRequestError('The main admin can’t be removed.', 403);
      demoAdmins = demoAdmins.filter((a) => a.id !== id);
      await mockDelay(null, 250);
      return;
    }
    await api.delete(`/admin/admins/${encodeURIComponent(id)}`);
  },

  // ---- Users -------------------------------------------------------------------------------------------

  async listUsers(query: AdminUserQuery, admin: AuthUser): Promise<AdminUserList> {
    if (!isLive('reports')) {
      requireAdmin(admin, 'see the user list');
      const needle = query.search?.trim().toLowerCase();
      const rows = directory()
        .map(toRow)
        .filter((u) => !query.role || query.role === 'all' || u.role === query.role)
        .filter((u) => !query.status || query.status === 'all' || u.status === query.status)
        .filter((u) => !needle || `${u.fullName} ${u.email}`.toLowerCase().includes(needle))
        .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt) || a.fullName.localeCompare(b.fullName));

      const result = paginate(rows, query.page, query.pageSize);
      const playerIds = result.data.filter((u) => u.role === 'player' || u.role === 'team_captain').map((u) => u.id);
      const scores = await profileService.getReliabilityScores(playerIds);
      return { ...result, data: result.data.map((u) => ({ ...u, reliabilityScore: scores[u.id]?.score })) };
    }
    return api.get<AdminUserList>('/admin/users', { params: { ...query } });
  },

  /** Suspending blocks sign-in until reinstated, and needs a reason. Admins can't suspend themselves or each other. */
  async setUserSuspended(admin: AuthUser, userId: string, suspended: boolean, reason = ''): Promise<AdminUserRow> {
    if (!isLive('reports')) {
      requireAdmin(admin, 'suspend or reinstate accounts');
      const user = directory().find((u) => u.id === userId);
      if (!user) throw new ApiRequestError('That user couldn’t be found.', 404);
      if (user.id === admin.id) throw new ApiRequestError('You can’t suspend your own account.', 422);
      if (user.role === 'admin') throw new ApiRequestError('Admin accounts can’t be suspended from here.', 403);

      if (suspended) {
        if (suspensions.has(userId)) throw new ApiRequestError('This account is already suspended.', 409);
        if (reason.trim().length < MIN_REASON_LENGTH) throw new ApiRequestError(`Give a reason (at least ${MIN_REASON_LENGTH} characters). The user will be able to see it.`, 422);
        suspensions.set(userId, { reason: reason.trim(), at: new Date().toISOString(), by: admin.id });
      } else {
        if (!suspensions.has(userId)) throw new ApiRequestError('This account isn’t suspended.', 409);
        suspensions.delete(userId);
        notifyUser(userId, 'system', 'Account reinstated', 'Your Matchify account has been reinstated.', '/dashboard');
      }
      return mockDelay(toRow(user), 400);
    }
    return api.patch<AdminUserRow>(`/admin/users/${userId}/suspension`, { suspended, reason });
  },

  // ---- Facilities --------------------------------------------------------------------------------------

  async listFacilities(query: AdminFacilityQuery, admin: AuthUser): Promise<AdminFacilityList> {
    if (!isLive('venues')) {
      requireAdmin(admin, 'see the facility list');
      const needle = query.search?.trim().toLowerCase();
      const all = groundService.getSnapshot().map((f) => facilityRow(f.id));
      const rows = all
        .filter((f) => !query.approval || query.approval === 'all' || f.approval === query.approval)
        .filter((f) => !needle || `${f.name} ${f.ownerName} ${f.city}`.toLowerCase().includes(needle))
        // Applications waiting longest come first; everything else alphabetical.
        .sort((a, b) => (a.approval === 'pending' ? 0 : 1) - (b.approval === 'pending' ? 0 : 1) || (a.approval === 'pending' ? a.submittedAt.localeCompare(b.submittedAt) : a.name.localeCompare(b.name)));
      return mockDelay({ ...paginate(rows, query.page, query.pageSize), pendingCount: all.filter((f) => f.approval === 'pending').length }, 350);
    }
    return api.get<AdminFacilityList>('/admin/facilities', { params: { ...query } });
  },

  /** Approving makes a facility visible and bookable; rejecting keeps it hidden and tells the owner why. */
  async decideFacility(admin: AuthUser, facilityId: string, decision: 'approved' | 'rejected', reason = ''): Promise<AdminFacilityRow> {
    if (!isLive('venues')) {
      requireAdmin(admin, 'approve or reject facilities');
      const facility = groundService.getSnapshot().find((g) => g.id === facilityId);
      const application = approvals.get(facilityId);
      if (!facility) throw new ApiRequestError('That facility no longer exists.', 404);
      if (!application || application.status !== 'pending') throw new ApiRequestError('This facility isn’t waiting for approval.', 409);
      if (decision === 'rejected' && reason.trim().length < MIN_REASON_LENGTH) throw new ApiRequestError(`Tell the owner why (at least ${MIN_REASON_LENGTH} characters).`, 422);

      approvals.set(facilityId, { ...application, status: decision, decidedAt: new Date().toISOString(), reason: decision === 'rejected' ? reason.trim() : undefined });
      notifyUser(
        facility.owner_id,
        'system',
        decision === 'approved' ? 'Facility approved' : 'Facility rejected',
        decision === 'approved' ? `${facility.name} is approved and now visible to players.` : `${facility.name} wasn’t approved: ${reason.trim()}`,
        '/facilities'
      );
      return mockDelay(facilityRow(facilityId), 400);
    }
    return api.patch<AdminFacilityRow>(`/admin/facilities/${facilityId}/review`, { decision, reason });
  },

  /** An admin closes or reopens an approved facility (for example after a complaint). */
  async setFacilityStatus(admin: AuthUser, facilityId: string, status: 'active' | 'inactive'): Promise<AdminFacilityRow> {
    if (!isLive('venues')) {
      requireAdmin(admin, 'change a facility’s status');
      const facility = groundService.getSnapshot().find((g) => g.id === facilityId);
      if (!facility) throw new ApiRequestError('That facility no longer exists.', 404);
      if ((approvals.get(facilityId)?.status ?? 'approved') !== 'approved') throw new ApiRequestError('Only approved facilities can be opened or closed here.', 409);
      await groundService.setStatus(facilityId, status);
      notifyUser(facility.owner_id, 'system', status === 'inactive' ? 'Facility deactivated' : 'Facility reactivated', `${facility.name} was ${status === 'inactive' ? 'deactivated' : 'reactivated'} by Matchify.`, '/facilities');
      return facilityRow(facilityId);
    }
    return api.patch<AdminFacilityRow>(`/admin/facilities/${facilityId}/status`, { status });
  },

  // ---- Review moderation -------------------------------------------------------------------------------

  async listReviews(query: AdminReviewQuery, admin: AuthUser): Promise<AdminReviewList> {
    if (!isLive('people')) {
      requireAdmin(admin, 'moderate reviews');
      const facilityName = (id: string) => groundService.getSnapshot().find((g) => g.id === id)?.name ?? 'Facility';
      const rows: AdminReviewRow[] = [
        ...reviewService.listAll().map((r): AdminReviewRow => ({ id: r.id, kind: 'facility', subjectName: facilityName(r.groundId), reviewerName: nameFor(r.reviewerId), rating: r.rating, comment: r.comment, createdAt: r.createdAt })),
        ...profileService.listAllReviews().map((r): AdminReviewRow => ({ id: r.id, kind: 'player', subjectName: nameFor(r.playerId), reviewerName: nameFor(r.reviewerId), rating: r.rating, comment: r.comment, createdAt: r.createdAt })),
      ];
      const needle = query.search?.trim().toLowerCase();
      const filtered = rows
        .filter((r) => !query.kind || query.kind === 'all' || r.kind === query.kind)
        .filter((r) => !query.maxRating || r.rating <= query.maxRating)
        .filter((r) => !needle || `${r.subjectName} ${r.reviewerName} ${r.comment ?? ''}`.toLowerCase().includes(needle))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return mockDelay(paginate(filtered, query.page, query.pageSize), 350);
    }
    return api.get<AdminReviewList>('/admin/reviews', { params: { ...query } });
  },

  async removeReview(admin: AuthUser, review: Pick<AdminReviewRow, 'id' | 'kind'>): Promise<{ success: true }> {
    requireAdmin(admin, 'remove reviews');
    return review.kind === 'facility' ? reviewService.remove(admin, review.id) : profileService.removeReview(admin, review.id);
  },
};
