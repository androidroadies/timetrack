import { describe, expect, it } from 'vitest';
import { tablePage } from '../src/shared/TableFrame';

describe('admin table pagination', () => {
  const rows = Array.from({ length: 41 }, (_, index) => index + 1);

  it('shows 20 rows per full page without skipping or repeating records', () => {
    const pages = [1, 2, 3].map(page => tablePage(rows, page));
    expect(pages.map(page => page.items.length)).toEqual([20, 20, 1]);
    expect(pages.flatMap(page => page.items)).toEqual(rows);
  });

  it('clamps the current page when records disappear', () => {
    expect(tablePage(rows.slice(0, 40), 3)).toMatchObject({ page: 2, pages: 2, start: 20 });
    expect(tablePage(rows.slice(0, 20), 2)).toMatchObject({ page: 1, pages: 1 });
    expect(tablePage([], 2)).toEqual({ page: 1, pages: 1, start: 0, items: [] });
  });
});
