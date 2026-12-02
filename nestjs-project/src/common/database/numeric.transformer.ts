import type { ValueTransformer } from 'typeorm';

/**
 * The `pg` driver returns `bigint` and `decimal` columns as strings to avoid
 * precision loss. The values stored through this transformer (byte sizes up
 * to 10 GiB, bit rates, durations with 3 decimals) are far below
 * `Number.MAX_SAFE_INTEGER`, so they are exposed as `number`.
 */
export const numericTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
