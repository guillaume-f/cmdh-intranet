import { QueryFailedError } from 'typeorm';

export const MYSQL_DUPLICATE_ENTRY_CODE = 'ER_DUP_ENTRY';

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: unknown } | undefined)?.code ===
      MYSQL_DUPLICATE_ENTRY_CODE
  );
}
