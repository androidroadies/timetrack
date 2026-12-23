import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems?: number;
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

/**
 * Consistent pagination bar for tables, galleries, and audit logs.
 */
export function Pagination({
  page,
  totalPages,
  totalItems,
  itemLabel = 'items',
  onPageChange,
  className = '',
}: PaginationProps) {
  if (totalPages <= 1) return null;

  return (
    <div className={`pagination-bar ${className}`.trim()}>
      <span className="muted text-[12px]">
        Page {page} of {totalPages}
        {typeof totalItems === 'number' ? ` · ${totalItems} ${itemLabel}` : ''}
      </span>
      <div className="flex items-center gap-[8px]">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={14} /> Previous
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
