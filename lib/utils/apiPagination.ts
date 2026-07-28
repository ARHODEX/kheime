import type { Request } from 'express';

export type ListQuery = {
  page: number;
  limit: number;
  offset: number;
  q: string;
};

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

export function parseListQuery(
  req: Request,
  opts?: { defaultLimit?: number; maxLimit?: number },
): ListQuery {
  const defaultLimit = opts?.defaultLimit ?? 50;
  const maxLimit = opts?.maxLimit ?? 100;
  const limit = Math.min(maxLimit, Math.max(1, Number(req.query.limit) || defaultLimit));
  const q = String(req.query.q || req.query.search || '').trim();
  const rawOffset = req.query.offset;
  const rawPage = req.query.page;
  let offset = 0;
  let page = 1;
  if (rawOffset != null && rawOffset !== '') {
    offset = Math.max(0, Number(rawOffset) || 0);
    page = Math.floor(offset / limit) + 1;
  } else {
    page = Math.max(1, Number(rawPage) || 1);
    offset = (page - 1) * limit;
  }
  return { page, limit, offset, q };
}

export function paginateArray<T>(items: T[], query: ListQuery): PaginatedResult<T> {
  let filtered = items;
  if (query.q) {
    const low = query.q.toLowerCase();
    filtered = items.filter((item) => JSON.stringify(item).toLowerCase().includes(low));
  }
  const total = filtered.length;
  const slice = filtered.slice(query.offset, query.offset + query.limit);
  return {
    items: slice,
    total,
    page: query.page,
    limit: query.limit,
    offset: query.offset,
    hasMore: query.offset + query.limit < total,
  };
}

export function paginatedJson<T>(items: T[], query: ListQuery) {
  return paginateArray(items, query);
}