/** Platform policies an admin can change (GET/PUT /admin/policies). */
export interface PlatformPolicies {
  penalties: { warnAfterNoShows: number; suspendAfterNoShows: number; windowDays: number; suspensionDays: [number, number, number] };
  /** AI no-show risk (0-1) at which the player is reminded 2 hours before, and the owner is alerted. */
  noShow: { reminderAt: number; ownerAlertAt: number };
}

export interface PoliciesView {
  policies: PlatformPolicies;
  defaults: PlatformPolicies;
  updatedAt: string | null;
  updatedBy: string | null;
}
