import { api, isLive, mockDelay } from './api';
import type { PlatformPolicies, PoliciesView } from '@/types';

/** Today's values (the API uses the same defaults until an admin saves). */
export const DEFAULT_POLICIES: PlatformPolicies = {
  penalties: { warnAfterNoShows: 1, suspendAfterNoShows: 3, windowDays: 30, suspensionDays: [7, 14, 30] },
  noShow: { reminderAt: 0.5, ownerAlertAt: 0.6 },
};

// Demo mode only: kept in memory for this tab.
let demo: PoliciesView = { policies: DEFAULT_POLICIES, defaults: DEFAULT_POLICIES, updatedAt: null, updatedBy: null };

/** System-level controls for admins (proposal: administrators "handle system-level controls and policies"). */
export const policiesService = {
  async get(): Promise<PoliciesView> {
    if (!isLive('reports')) return mockDelay(demo, 200);
    return api.get<PoliciesView>('/admin/policies');
  },

  async save(policies: PlatformPolicies, adminName: string): Promise<PoliciesView> {
    if (!isLive('reports')) {
      demo = { policies, defaults: DEFAULT_POLICIES, updatedAt: new Date().toISOString(), updatedBy: adminName };
      return mockDelay(demo, 300);
    }
    return api.put<PoliciesView>('/admin/policies', policies);
  },

  async reset(): Promise<PoliciesView> {
    if (!isLive('reports')) {
      demo = { policies: DEFAULT_POLICIES, defaults: DEFAULT_POLICIES, updatedAt: null, updatedBy: null };
      return mockDelay(demo, 300);
    }
    return api.delete<PoliciesView>('/admin/policies');
  },
};
