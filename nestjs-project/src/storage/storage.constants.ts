/**
 * Injection tokens of the two S3 clients:
 * - INTERNAL (`S3_ENDPOINT`): every call made by the API and the worker.
 * - PUBLIC (`S3_PUBLIC_ENDPOINT`): only to presign URLs handed to clients,
 *   because the signature covers the host.
 */
export const STORAGE_S3_CLIENT = {
  INTERNAL: Symbol('STORAGE_S3_CLIENT_INTERNAL'),
  PUBLIC: Symbol('STORAGE_S3_CLIENT_PUBLIC'),
} as const;

/** S3 maximum (and default) number of parts returned by one ListParts page. */
export const LIST_PARTS_PAGE_SIZE = 1000;

/** `lib-storage` settings for the worker output uploads (TD-15). */
export const OUTPUT_UPLOAD = {
  PART_SIZE_BYTES: 64 * 1024 * 1024,
  QUEUE_SIZE: 4,
} as const;
