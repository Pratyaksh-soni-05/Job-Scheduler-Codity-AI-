import { Request } from 'express';

export interface PageParams {
  limit: number;
  offset: number;
  page: number;
}

// Shared cursor-free (offset) pagination for list endpoints. Offset paging
// is intentionally simple here since job/log tables are indexed on the
// columns we sort by; a cursor-based scheme is noted as a scaling follow-up
// in DESIGN_DECISIONS.md for very deep pagination.
export function getPageParams(req: Request, defaultLimit = 25, maxLimit = 100): PageParams {
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(String(req.query.limit ?? defaultLimit), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

export function paginated<T>(items: T[], total: number, params: PageParams) {
  return {
    data: items,
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.ceil(total / params.limit),
    },
  };
}
