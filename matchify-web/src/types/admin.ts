import type { PaginatedResponse } from './api';
import type { RoleName } from './entities';

export interface AdminOverviewStats {
  totalUsers: number;
  totalFacilities: number;
  bookingsThisMonth: number;
  platformRevenue: number; // PKR, this month
  activeMatches: number;
  openTournaments: number;
  newUsersThisWeek?: number;
  pendingFacilities?: number;
}

export interface AdminRecentUser {
  id: string;
  fullName: string;
  email: string;
  role: RoleName;
  joinedAt: string; // ISO
  status: AdminUserStatus;
}

export interface AdminPendingFacility {
  id: string;
  name: string;
  ownerName: string;
  city: string;
  submittedAt: string; // ISO
}

export interface AdminOverview {
  stats: AdminOverviewStats;
  recentUsers: AdminRecentUser[];
  pendingFacilities: AdminPendingFacility[];
}

/** Deactivated = the person closed their own account; suspended = an admin did. */
export type AdminUserStatus = 'active' | 'suspended' | 'deactivated';

export interface AdminUserRow {
  id: string;
  fullName: string;
  email: string;
  role: RoleName;
  joinedAt: string; // ISO
  status: AdminUserStatus;
  suspension?: { reason: string; at: string };
  /** Players and captains only. */
  reliabilityScore?: number;
  phone?: string;
  lastActiveAt?: string; // ISO
  bookingsCount?: number;
  matchesCount?: number;
}

export interface AdminUserQuery {
  search?: string;
  role?: RoleName | 'all';
  status?: AdminUserStatus | 'all';
  page?: number;
  pageSize?: number;
}

export type AdminUserList = PaginatedResponse<AdminUserRow>;

export type AdminApproval = 'pending' | 'approved' | 'rejected';

export interface AdminFacilityRow {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  city: string;
  status: 'active' | 'temporarily_closed' | 'inactive';
  approval: AdminApproval;
  approvalReason?: string;
  submittedAt: string; // ISO
  courtsCount: number;
  rating: number;
  reviewsCount: number;
  /** Approved but not shown to players, and why. */
  hiddenReason?: 'owner_inactive' | 'removed' | 'closed' | 'no_courts';
}

export interface AdminFacilityQuery {
  search?: string;
  approval?: AdminApproval | 'all';
  page?: number;
  pageSize?: number;
}

export type AdminFacilityList = PaginatedResponse<AdminFacilityRow> & { pendingCount: number };

export interface AdminReviewRow {
  id: string;
  kind: 'facility' | 'player';
  subjectName: string;
  reviewerName: string;
  rating: number;
  comment?: string;
  createdAt: string; // ISO
}

export interface AdminReviewQuery {
  search?: string;
  kind?: 'facility' | 'player' | 'all';
  maxRating?: number;
  page?: number;
  pageSize?: number;
}

export type AdminReviewList = PaginatedResponse<AdminReviewRow>;

/** An admin account. The main admin adds and removes junior admins. */
export interface AdminAccount {
  id: string;
  fullName: string;
  email: string;
  level: 'main' | 'junior';
  joinedAt: string;
  status: 'active' | 'suspended';
}
