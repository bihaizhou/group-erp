import type { DatabaseConnection } from '@nocobase/db';

/**
 * PostgreSQL transactions have their own collection registry. Resolve the
 * common schemas on that transaction before it acquires the organization
 * row, so catalog inspection does not block other document writers.
 * Never read business records, policies or lock values in this step.
 */
export async function prepareTransactionCollections(
  tx: DatabaseConnection,
  names: readonly string[],
) {
  if (tx.dialect !== 'postgres') return;
  // One connection per transaction. Avoid queueing concurrent driver calls.
  for (const name of names) await tx.collections.get(name);
}
