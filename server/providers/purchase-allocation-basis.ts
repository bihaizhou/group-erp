import type { RepositoryRecord } from '@nocobase/db';
import { executionText as text } from './execution-access.js';
import { stockMicros } from './inventory-quantity.js';

/**
 * Closing an unreceived balance releases the corresponding allocations.
 * A replacement is not additional demand. Closing only replacement units can
 * leave the committed total above base minus closed. Unallocated quantities
 * must still count in the denominator. All values here are in base units.
 */
export function purchaseAllocationBasis(active: readonly RepositoryRecord[]) {
  const totals = new Map<string, bigint>();
  for (const row of active) {
    const id = text(row.orderLineId);
    totals.set(
      id,
      (totals.get(id) ?? 0n) + stockMicros(text(row.baseQuantity)),
    );
  }
  return (line: RepositoryRecord) => {
    const base = stockMicros(text(line.baseQuantity)),
      closed = stockMicros(text(line.closedQuantity ?? '0')),
      allocated = totals.get(text(line.id)) ?? 0n;
    if (closed === 0n) return base;
    return base - closed > allocated ? base - closed : allocated;
  };
}
