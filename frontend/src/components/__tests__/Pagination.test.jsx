import { useState } from 'react';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Pagination } from '../arc/pagination/pagination';
import AppPagination from '../core/AppPagination';
import { useCollectionPage } from '../../hooks/useCollectionPage';
import { readPage } from '../../lib/pagination';

function Pager({ count = 12, busy = false }) {
  const [page, setPage] = useState(1);
  return <AppPagination page={page} pageCount={count} onPageChange={setPage} busy={busy} label="Result pages" />;
}

describe('Arc pagination', () => {
  it('moves a bounded five-page window with one current page and correct end buttons', async () => {
    const u = userEvent.setup(); render(<Pager />);
    const nav = screen.getByRole('navigation', { name: 'Result pages' });
    expect(within(nav).getByLabelText('Previous page')).toBeDisabled();
    await u.click(within(nav).getByLabelText('Page 5'));
    expect(within(nav).getByLabelText('Page 5')).toHaveAttribute('aria-current', 'page');
    await u.click(within(nav).getByLabelText('Page 7'));
    await u.click(within(nav).getByLabelText('Page 9'));
    await u.click(within(nav).getByLabelText('Page 11'));
    await u.click(within(nav).getByLabelText('Next page'));
    expect(screen.getByRole('status')).toHaveTextContent('Page 12 of 12');
    expect(within(nav).getByLabelText('Next page')).toBeDisabled();
    await waitFor(() => expect(within(nav).getAllByRole('button', { name: /^Page / })).toHaveLength(5));
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });
  it('keeps all navigation disabled while a page is being fetched', () => {
    render(<Pager busy />);
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Loading page');
  });
  it('handles empty, single-page, invalid, and out-of-range bounds', () => {
    const { rerender } = render(<Pagination page={1} pageCount={0} onPageChange={() => {}} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Pagination page={99} pageCount={1} onPageChange={() => {}} />);
    expect(screen.getByLabelText('Page 1')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Next page')).toBeDisabled();
    rerender(<Pagination page={NaN} pageCount={3} onPageChange={() => {}} />);
    expect(screen.getByLabelText('Page 1')).toHaveAttribute('aria-current', 'page');
  });
});

it('resets filtered collections and clamps the page after deletion without changing aggregate data', () => {
  const records = Array.from({ length: 25 }, (_, id) => ({ id }));
  const { result, rerender } = renderHook(({ items, filter }) => useCollectionPage(items, 12, filter), { initialProps: { items: records, filter: 'all' } });
  act(() => result.current.onPageChange(3)); expect(result.current.items.map(x => x.id)).toEqual([24]);
  rerender({ items: records.slice(0, 24), filter: 'all' });
  expect(result.current.page).toBe(2); expect(result.current.items).toHaveLength(12);
  rerender({ items: records, filter: 'active' }); expect(result.current.page).toBe(1);
  expect(records).toHaveLength(25);
});

it('uses real totals, including an empty page beyond the current last page', () => {
  expect(readPage({ data: [], total: 48 }, 24)).toEqual({ data: [], total: 48, pageCount: 2 });
  expect(readPage({ data: [], total: 0 }, 24).pageCount).toBe(0);
  expect(() => readPage({ data: [], has_more: true }, 24)).toThrow('Invalid pagination total');
  expect(() => readPage({ data: [], total: -1 }, 24)).toThrow('Invalid pagination total');
});
