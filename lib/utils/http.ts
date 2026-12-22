import type { Request, Response } from 'express';

/** Stable API version exposed on every JSON response. */
export const API_VERSION = '1';

export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'account_suspended'
  | 'not_found'
  | 'bad_request'
  | 'conflict'
  | 'rate_limited'
  | 'internal'
  | 'scope_disabled'
  | 'artist_not_verified'
  | 'payload_too_large'
  | 'upload_error'
  | 'missing_chunk'
  | 'size_mismatch';

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode;
    message: string;
  };
  path?: string;
  scope?: string;
};

export function sendApiError(
  res: Response,
  status: number,
  code: ApiErrorCode,
  message: string,
  extra?: Partial<Omit<ApiErrorBody, 'error'>>,
): void {
  res.setHeader('X-API-Version', API_VERSION);
  res.status(status).json({
    error: { code, message },
    ...extra,
  } satisfies ApiErrorBody);
}

export function sendApiOk<T extends Record<string, unknown>>(res: Response, body: T, status = 200): void {
  res.setHeader('X-API-Version', API_VERSION);
  res.status(status).json(body);
}

/** Attach version header to all /api JSON responses. */
export function apiVersionMiddleware(_req: Request, res: Response, next: () => void): void {
  res.setHeader('X-API-Version', API_VERSION);
  next();
}

export type PaginatedMeta = {
  total: number;
  page: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

export function paginatedPayload<T>(items: T[], meta: PaginatedMeta): PaginatedMeta & { items: T[] } {
  return { items, ...meta };
}
