import { STORE_FORMAT_VERSION } from './schema.js';
import { StoreError } from './errors.js';

/**
 * Format upgrade hook. Phase 0 defines only format 1, so the check refuses files from a
 * newer or unknown format. When the schema changes shape in a later phase, an upgrader is
 * added here and runs before the file is used.
 */
export function assertSupportedFormat(format: unknown, table: string): void {
  if (format !== STORE_FORMAT_VERSION) {
    throw new StoreError('CORRUPT_FILE', `${table}.json is format ${String(format)}; this build supports format ${STORE_FORMAT_VERSION}`);
  }
}
