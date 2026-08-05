/**
 * Response shapes shared by every module. There are exactly three (docs/API.md): a bare resource,
 * a paginated collection, and the error envelope the error handler produces.
 */

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  data: T[];
  pagination: Pagination;
}

/**
 * LEARNING: the collection envelope exists because a bare JSON array has nowhere to put `total`.
 * You could return the count in a header, but then every client has to know to read it, and
 * caches/proxies are free to drop headers they don't understand. Body wins.
 *
 * `totalPages` is derived rather than stored so it can never disagree with `total` and `limit`.
 */
export function paginated<T>(
  data: T[],
  meta: { page: number; limit: number; total: number },
): Paginated<T> {
  return {
    data,
    pagination: {
      page: meta.page,
      limit: meta.limit,
      total: meta.total,
      totalPages: Math.max(1, Math.ceil(meta.total / meta.limit)),
    },
  };
}
