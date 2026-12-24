import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

const DEFAULT_PAGE_SIZE = 20;
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

export function tablePage<T>(rows: readonly T[], requested: number, pageSize = DEFAULT_PAGE_SIZE) {
  const safeSize = Math.max(1, pageSize);
  const pages = Math.max(1, Math.ceil(rows.length / safeSize));
  const page = Math.max(1, Math.min(requested, pages));
  const start = (page - 1) * safeSize;
  return { page, pages, start, items: rows.slice(start, start + safeSize) };
}

export function useTablePage<T>(rows: readonly T[], ...filters: string[]) {
  const key = JSON.stringify(filters);
  const [pageSize, setPageSizeState] = useState(DEFAULT_PAGE_SIZE);
  const [state, setState] = useState({ key, page: 1 });
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // A printout or PDF has to contain every row, not only the page on screen.
    const showAll = () => flushSync(() => setPrinting(true));
    const restore = () => setPrinting(false);
    window.addEventListener('beforeprint', showAll);
    window.addEventListener('afterprint', restore);
    return () => {
      window.removeEventListener('beforeprint', showAll);
      window.removeEventListener('afterprint', restore);
    };
  }, []);
  const result = tablePage(rows, state.key === key ? state.page : 1, pageSize);
  if (state.key !== key || state.page !== result.page) {
    setState({ key, page: result.page });
  }
  return {
    ...result,
    items: printing ? [...rows] : result.items,
    pageSize,
    total: rows.length,
    goTo: (page: number) => setState({ key, page }),
    setPageSize: (nextSize: number) => {
      setPageSizeState(nextSize);
      setState({ key, page: 1 });
    },
  };
}

type Props = {
  label: string;
  pagination: ReturnType<typeof useTablePage>;
  children: ReactNode;
  desktop?: boolean;
  showPageSize?: boolean;
};

export function TableFrame({ label, pagination, children, desktop, showPageSize = true }: Props) {
  const { page, pages, start, items, total, pageSize, goTo, setPageSize } = pagination;
  const button = desktop
    ? 'rounded border px-3 py-1 disabled:opacity-40 dark:border-slate-600'
    : 'btn btn-secondary btn-sm';
  const showControls = pages > 1 || (showPageSize && !desktop && total > PAGE_SIZE_OPTIONS[0]);
  return (
    <>
      {desktop ? <div className="overflow-x-auto">{children}</div> : (
        <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>{children}</div>
      )}
      {showControls && (
        <nav
          aria-label={label + ' pagination'}
          className={desktop
            ? 'flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-slate-600 dark:text-slate-300'
            : 'pagination-bar'}
          style={{ flexWrap: 'wrap' }}
        >
          <span aria-live="polite" className={desktop ? 'tabular-nums' : 'muted tabular'} style={{ fontSize: 13 }}>
            {start + 1}–{start + items.length} of {total} · Page {page} of {pages}
          </span>
          <div className="flex flex-wrap items-center gap-[8px]">
            {showPageSize && !desktop && total > PAGE_SIZE_OPTIONS[0] && (
              <label className="pagination-size">
                <span className="muted text-[12px]">Rows</span>
                <select
                  className="select pagination-size-select"
                  aria-label={`${label} rows per page`}
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </label>
            )}
            {pages > 1 && (
              <>
                <button type="button" className={button} disabled={page === 1} onClick={() => goTo(page - 1)}>
                  Previous
                </button>
                <button type="button" className={button} disabled={page === pages} onClick={() => goTo(page + 1)}>
                  Next
                </button>
              </>
            )}
          </div>
        </nav>
      )}
    </>
  );
}
