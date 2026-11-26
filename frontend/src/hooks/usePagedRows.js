import { useInfiniteQuery } from '@tanstack/react-query';

const size = 50;
export function usePagedRows(key, load, cursorOf, options = {}) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null,
    queryFn: async ({pageParam, signal}) => {
      const rows = await load(pageParam, size, signal);
      // During rollout an older server can ignore the cursor and repeat the first page.
      const previous = pageParam == null ? -1 : rows.findIndex(row => cursorOf(row) === pageParam);
      return previous < 0 ? rows : rows.slice(previous + 1);
    },
    getNextPageParam: rows => rows.length === size ? cursorOf(rows.at(-1)) : undefined,
    select: data => data.pages.flat(),
    ...options,
  });
}
