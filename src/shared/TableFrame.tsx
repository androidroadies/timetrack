import { useState, type ReactNode } from 'react';

const PAGE_SIZE = 20;

export function tablePage<T>(rows: readonly T[], requested: number) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.max(1, Math.min(requested, pages));
  const start = (page - 1) * PAGE_SIZE;
  return { page, pages, start, items: rows.slice(start, start + PAGE_SIZE) };
}

export function useTablePage<T>(rows: readonly T[], ...filters: string[]) {
  const key = JSON.stringify(filters);
  const [state, setState] = useState({ key, page: 1 });
  const result = tablePage(rows, state.key === key ? state.page : 1);
  if (state.key !== key || state.page !== result.page) {
    setState({ key, page: result.page });
  }
  return { ...result, total: rows.length, goTo: (page: number) => setState({ key, page }) };
}

type Props = {
  label: string;
  pagination: ReturnType<typeof useTablePage>;
  children: ReactNode;
  desktop?: boolean;
};

export function TableFrame({ label, pagination, children, desktop }: Props) {
  const { page, pages, start, items, total, goTo } = pagination;
  const button = desktop
    ? 'rounded border px-3 py-1 disabled:opacity-40 dark:border-slate-600'
    : 'btn btn-secondary btn-sm';
  return (
    <>
      <div className={desktop ? 'overflow-x-auto' : 'table-wrap'}>{children}</div>
      {pages > 1 && (
        <nav
          aria-label={label + ' pagination'}
          className={desktop
            ? 'flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-slate-600 dark:text-slate-300'
            : 'pagination-bar'}
          style={{ flexWrap: 'wrap' }}
        >
          <button type="button" className={button} disabled={page === 1} onClick={() => goTo(page - 1)}>
            Previous
          </button>
          <span aria-live="polite" className={desktop ? 'tabular-nums' : 'muted tabular'} style={{ fontSize: 13 }}>
            {start + 1}–{start + items.length} of {total} · Page {page} of {pages}
          </span>
          <button type="button" className={button} disabled={page === pages} onClick={() => goTo(page + 1)}>
            Next
          </button>
        </nav>
      )}
    </>
  );
}
