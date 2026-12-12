import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
}

export function Pagination({ page, totalPages, total, pageSize, onPageChange, itemLabel = 'results' }: PaginationProps) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const button =
    'flex h-9 items-center gap-1 rounded-full border border-border-strong px-4 text-sm font-medium text-text transition-colors hover:border-selected hover:bg-selected hover:text-on-selected disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border-strong disabled:hover:bg-transparent disabled:hover:text-text';

  return (
    <nav className="flex flex-col items-center justify-between gap-3 sm:flex-row" aria-label="Pagination">
      <p className="text-sm text-text-muted" aria-live="polite">
        Showing <span className="text-text">{from}–{to}</span> of <span className="text-text">{total}</span> {itemLabel}
      </p>
      <div className="flex items-center gap-2">
        <button className={button} disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
          <ChevronLeft size={15} /> Previous
        </button>
        <span className="min-w-[5.5rem] text-center text-sm text-text-muted">
          Page {page} of {totalPages}
        </span>
        <button className={button} disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
          Next <ChevronRight size={15} />
        </button>
      </div>
    </nav>
  );
}
