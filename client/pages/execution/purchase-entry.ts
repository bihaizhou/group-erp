import type { InputLine } from './model.js';

export function syncPurchaseLine(
  previous: InputLine | undefined,
  next: InputLine,
): InputLine {
  const old = previous?.selection,
    selection = next.selection;
  if (!old) return next;
  if (old.skuId !== selection?.skuId)
    return { ...next, unitPrice: null, allocations: [] };
  if (
    old.unitId !== selection?.unitId ||
    old.unitRuleId !== selection?.unitRuleId
  )
    return { ...next, unitPrice: null };
  // One request in base units is a single quantity. Keep independent splits and measured packages explicit.
  const allocations = next.allocations;
  if (
    selection &&
    !selection.unitRuleId &&
    selection.quantity !== old.quantity &&
    allocations?.length === 1 &&
    previous?.allocations?.length === 1 &&
    previous.allocations[0].baseQuantity === old.quantity
  )
    return {
      ...next,
      allocations: [{ ...allocations[0], baseQuantity: selection.quantity }],
    };
  return next;
}

export function selectedPurchaseItems<
  T extends {
    requestId: string;
    id: string;
    remainingQuantity: string;
    skuId?: string;
    baseUnitId?: string;
  },
>(rows: T[], requestIds: string[], lineKey: string) {
  const requestSet = new Set(requestIds),
    lineSet = lineKey ? new Set(lineKey.split(',')) : null;
  return rows.filter(
    (item) =>
      requestSet.has(item.requestId) &&
      (!lineSet || lineSet.has(item.id)) &&
      item.remainingQuantity &&
      Number(item.remainingQuantity) > 0 &&
      item.skuId &&
      item.baseUnitId,
  );
}
