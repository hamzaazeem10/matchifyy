// Moderation state kept outside the services that read it, so Discover, booking and sign-in can all check it without
// importing the admin service (which would be a circular dependency). In production these are columns / tables:
// see docs/BACKEND_REQUIREMENTS.md.

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface FacilityApproval {
  facilityId: string;
  ownerId: string;
  submittedAt: string;
  status: ApprovalStatus;
  decidedAt?: string;
  reason?: string;
}

export interface Suspension {
  reason: string;
  at: string;
  by: string;
}

/** Only facilities created in this session need approval; every seeded facility is already approved. */
export const approvals = new Map<string, FacilityApproval>();
export const suspensions = new Map<string, Suspension>();

export const approvalStatusOf = (facilityId: string): ApprovalStatus => approvals.get(facilityId)?.status ?? 'approved';

/** Players only ever see approved facilities. */
export const isFacilityVisible = (facilityId: string): boolean => approvalStatusOf(facilityId) === 'approved';
