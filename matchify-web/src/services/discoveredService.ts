import { api } from '@/services/api';
import type { DiscoveredDetail, DiscoveredMapResult, DiscoveredQuery, DiscoveredResult } from '@/types';

/**
 * Discovered sports facilities (read-only). This data lives only on the server (data/facilities and, once approved,
 * the discovered_facilities table), so there is no demo copy: without the API the Explore page says so.
 */
const params = (q: DiscoveredQuery) => ({
  city: q.city,
  sport: q.sport,
  verification: q.verification,
  q: q.q?.trim() || undefined,
  page: q.page,
  page_size: q.pageSize,
});

export const discoveredService = {
  list: (q: DiscoveredQuery = {}) => api.get<DiscoveredResult>('/discovered-facilities', { params: params(q) }),
  map: (q: DiscoveredQuery = {}) => api.get<DiscoveredMapResult>('/discovered-facilities/map', { params: params({ ...q, page: undefined, pageSize: undefined }) }),
  get: (id: string) => api.get<DiscoveredDetail>(`/discovered-facilities/${encodeURIComponent(id)}`),
};
