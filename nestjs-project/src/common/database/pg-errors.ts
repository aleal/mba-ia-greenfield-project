import { QueryFailedError } from 'typeorm';

const PG_UNIQUE_VIOLATION = '23505';

interface PgDriverError {
  code: string;
  detail?: string;
}

function isPgDriverError(value: unknown): value is PgDriverError {
  if (typeof value !== 'object' || value === null) return false;
  const { code } = value as Record<string, unknown>;
  return typeof code === 'string';
}

/**
 * True when `err` is a PostgreSQL unique violation on `column`
 * (the driver reports it in `detail` as `Key (column)=(value) already exists.`).
 */
export function isPgUniqueViolationOnColumn(
  err: unknown,
  column: string,
): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driverError: unknown = err.driverError;
  if (!isPgDriverError(driverError)) return false;
  return (
    driverError.code === PG_UNIQUE_VIOLATION &&
    typeof driverError.detail === 'string' &&
    driverError.detail.includes(`(${column})`)
  );
}
