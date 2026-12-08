import { api, ApiRequestError, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { groundService } from './groundService';
import { nameFor, notifyUser } from './people';
import { playerIdFor } from '@/data/bookingsData';
import { mockFacilities } from '@/data/facilitiesData';
import { reviewsFor } from '@/data/facilityExtras';
import type { AuthUser, FacilityReview, ReviewEligibility, ReviewInput } from '@/types';

// ---------------------------------------------------------------------------
// MOCK over the real `ground_reviews` table (ground_id, player_id, rating, comment, created_at). Rules: only players
// can review; only after a *completed* booking at that facility; one review per player per facility. Adding or
// removing a review moves the facility's average rating (the backend maintains this in production).
// ---------------------------------------------------------------------------

interface StoredReview {
  id: string;
  ground_id: string;
  reviewer_id: string;
  rating: number;
  comment?: string;
  created_at: string;
}

let store: StoredReview[] | null = null;
function data(): StoredReview[] {
  if (!store) {
    // Seed only the original facilities: one created later starts with no reviews, whenever this store is first used.
    store = mockFacilities.flatMap((g) =>
      reviewsFor(g.id).map((r): StoredReview => ({ id: r.id, ground_id: g.id, reviewer_id: playerIdFor(r.playerName), rating: r.rating, comment: r.comment, created_at: r.createdAt }))
    );
  }
  return store;
}

const view = (r: StoredReview): FacilityReview => ({ id: r.id, playerName: nameFor(r.reviewer_id), rating: r.rating, comment: r.comment ?? '', createdAt: r.created_at });

export const reviewService = {
  /** Mock-only: a facility's reviews, newest first (shown on its page). */
  listForGround(groundId: string): FacilityReview[] {
    return data()
      .filter((r) => r.ground_id === groundId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 10)
      .map(view);
  },

  /** Mock-only: every facility review with who wrote it, for admin moderation. */
  listAll(): { id: string; groundId: string; reviewerId: string; rating: number; comment?: string; createdAt: string }[] {
    return data().map((r) => ({ id: r.id, groundId: r.ground_id, reviewerId: r.reviewer_id, rating: r.rating, comment: r.comment, createdAt: r.created_at }));
  },

  /** Mock-only: can this person review this facility right now, and if not, why? */
  eligibility(viewer: AuthUser, groundId: string): ReviewEligibility {
    if (viewer.role !== 'player' && viewer.role !== 'team_captain') return { allowed: false };
    if (data().some((r) => r.ground_id === groundId && r.reviewer_id === viewer.id)) return { allowed: false, reason: 'You’ve already reviewed this facility.' };
    const played = bookingService.getSnapshot().some((b) => b.player_id === viewer.id && b.ground_id === groundId && b.status === 'completed');
    return played ? { allowed: true } : { allowed: false, reason: 'You can review a facility after you’ve played there.' };
  },

  async create(viewer: AuthUser, groundId: string, input: ReviewInput): Promise<FacilityReview[]> {
    if (!isLive('people')) {
      const facility = groundService.getSnapshot().find((g) => g.id === groundId);
      if (!facility) throw new ApiRequestError('That facility no longer exists.', 404);
      if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new ApiRequestError('Choose a rating from 1 to 5 stars.', 422);
      if (input.comment.length > 300) throw new ApiRequestError('Keep your review under 300 characters.', 422);
      const check = reviewService.eligibility(viewer, groundId);
      if (!check.allowed) throw new ApiRequestError(check.reason ?? 'Only players can review facilities.', check.reason?.includes('already') ? 409 : 403);

      data().push({ id: `grev_new_${Math.random().toString(36).slice(2, 8)}`, ground_id: groundId, reviewer_id: viewer.id, rating: input.rating, comment: input.comment.trim() || undefined, created_at: new Date().toISOString() });
      groundService.applyReview(groundId, input.rating, 1);
      notifyUser(facility.owner_id, 'system', 'New review', `${viewer.full_name} gave ${facility.name} ${input.rating} ${input.rating === 1 ? 'star' : 'stars'}.`, '/facilities');
      return mockDelay(reviewService.listForGround(groundId), 400);
    }
    return api.post<FacilityReview[]>(`/grounds/${groundId}/reviews`, input);
  },

  /** Moderation: an admin removes a review, and the facility's rating is recalculated without it. */
  async remove(admin: AuthUser, reviewId: string): Promise<{ success: true }> {
    if (!isLive('people')) {
      if (admin.role !== 'admin') throw new ApiRequestError('Only admins can remove reviews.', 403);
      const review = data().find((r) => r.id === reviewId);
      if (!review) throw new ApiRequestError('That review no longer exists.', 404);
      store = data().filter((r) => r.id !== reviewId);
      groundService.applyReview(review.ground_id, review.rating, -1);
      return mockDelay({ success: true }, 350);
    }
    return api.delete(`/admin/ground-reviews/${reviewId}`);
  },
};
