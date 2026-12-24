import type { RepositoryRecord } from '@nocobase/db';
import type { executionRepo } from './execution-access.js';
import { materialIdFilter } from './material-filters.js';

type Reader = Pick<ReturnType<typeof executionRepo>, 'findOne' | 'findMany'>;

/** Read one page's references through the caller's already scoped repository. */
export async function scopedReferences(
  reader: Reader,
  values: readonly unknown[],
  field: 'id' | 'accountId' = 'id',
) {
  const keys = [
    ...new Set(values.filter((v): v is string => typeof v === 'string' && !!v)),
  ];
  const result = new Map<string, RepositoryRecord>();
  // Leave space for the record policy's own bind parameters on SQLite.
  for (let i = 0; i < keys.length; i += 200) {
    const batch = keys.slice(i, i + 200);
    const rows = await reader.findMany({
      filter: (f) => materialIdFilter(f, field, batch),
      limit: batch.length + 1,
    });
    const seen = new Set<unknown>();
    const ambiguous = rows.some((row) => {
      const key = row[field];
      if (typeof key !== 'string' || !key || seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (ambiguous) {
      // Hidden join keys and non-unique account mappings cannot be paired
      // by position. Preserve the original scoped findOne semantics.
      for (const key of batch) {
        const row = await reader.findOne({ filter: { [field]: key } });
        if (row) result.set(key, row);
      }
    } else {
      for (const row of rows) result.set(row[field] as string, row);
    }
  }
  return result;
}
