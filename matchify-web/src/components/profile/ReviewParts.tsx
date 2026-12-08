import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { StarPicker } from '@/components/ui/StarPicker';
import { StarRating } from '@/components/ui/StarRating';
import { Textarea } from '@/components/ui/Textarea';
import { formatRelativeTime } from '@/utils/formatters';
import type { PlayerReviewView, ReviewEligibility } from '@/types';

interface ReviewModalProps {
  playerName: string;
  onSubmit: (rating: number, comment: string) => Promise<void>;
  onClose: () => void;
}

/** Mounted only while open, so it always starts fresh. */
export function ReviewModal({ playerName, onSubmit, onClose }: ReviewModalProps) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [ratingError, setRatingError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (rating === 0) {
      setRatingError('Choose a star rating.');
      return;
    }
    setSaving(true);
    setServerError(null);
    try {
      await onSubmit(rating, comment);
      onClose();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title={`Review ${playerName}`}
      description="Reviews are public and can’t be edited later, so keep it fair and friendly."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="review-form" disabled={saving}>
            {saving ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Posting…
              </>
            ) : (
              'Post review'
            )}
          </Button>
        </>
      }
    >
      <form id="review-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <StarPicker label="Your rating" value={rating} onChange={(v) => { setRating(v); setRatingError(undefined); }} error={ratingError} />
        <Textarea label="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="How was it to play with them?" hint={`${comment.length}/300`} />
        {serverError && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}

interface ReviewsSectionProps {
  reviews: PlayerReviewView[];
  summary: { average: number | null; count: number };
  eligibility: ReviewEligibility;
  isSelf: boolean;
  onWrite: () => void;
}

export function ReviewsSection({ reviews, summary, eligibility, isSelf, onWrite }: ReviewsSectionProps) {
  return (
    <Card>
      <CardHeader
        title="Player reviews"
        description="From people who have played with them"
        action={
          eligibility.allowed ? (
            <Button size="sm" onClick={onWrite}>
              Write a review
            </Button>
          ) : undefined
        }
      />
      {summary.average !== null ? (
        <div className="mb-4 flex items-center gap-3">
          <p className="font-display text-3xl font-extrabold text-text">{summary.average.toFixed(1)}</p>
          <div>
            <StarRating rating={summary.average} size={15} />
            <p className="mt-0.5 text-xs text-text-muted">
              {summary.count} {summary.count === 1 ? 'review' : 'reviews'}
            </p>
          </div>
        </div>
      ) : (
        <p className="mb-2 text-sm text-text-muted">No reviews yet.</p>
      )}

      {reviews.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {reviews.map((r) => (
            <li key={r.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-text">{r.reviewerName}</p>
                <p className="text-xs text-text-faint">{formatRelativeTime(r.createdAt)}</p>
              </div>
              <StarRating rating={r.rating} size={12} className="mt-1" />
              {r.comment && <p className="mt-1.5 text-sm text-text-muted">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}

      {!eligibility.allowed && !isSelf && eligibility.reason && <p className="mt-4 text-xs text-text-faint">{eligibility.reason}</p>}
    </Card>
  );
}
