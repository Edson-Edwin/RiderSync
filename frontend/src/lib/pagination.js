/** Legacy arrays remain readable during rollout; paged APIs provide real bounds. */
export function readPage(response, pageSize) {
  const data = Array.isArray(response) ? response : response?.data ?? [];
  if (!Array.isArray(data)) throw new Error('Invalid paginated response');
  const total = Array.isArray(response) ? data.length : (response?.total ?? (response?.has_more === false ? data.length : undefined));
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid pagination total');
  return { data, total, pageCount: Math.ceil(total / pageSize), ...(Array.isArray(response?.joined_ids) ? { joinedIds: response.joined_ids } : {}) };
}

// Keep navigation mounted while fetching, without showing the previous page's rows.
export const pendingPage = previous => previous ? { ...previous, data: [] } : undefined;
