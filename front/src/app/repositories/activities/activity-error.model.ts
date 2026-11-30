import { HttpErrorResponse } from '@angular/common/http';

/** Copy of backend `ACTIVITY_ERROR_CODES` (backend/src/activities/activity-errors.ts, ADR-0002). */
export const ACTIVITY_ERROR_CODES = {
  NOT_PUBLISHED: 'ACTIVITY_NOT_PUBLISHED',
  HAS_PARTICIPATIONS: 'ACTIVITY_HAS_PARTICIPATIONS',
} as const;

export type ActivityErrorCode = (typeof ACTIVITY_ERROR_CODES)[keyof typeof ACTIVITY_ERROR_CODES];

export function isNotFoundError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}

export function hasApiErrorCode(error: unknown, code: ActivityErrorCode): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 400 &&
    (error.error as { code?: unknown } | null)?.code === code
  );
}
