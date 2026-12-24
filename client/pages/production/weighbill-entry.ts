type Mode = 'disposal_fee' | 'purchase_cost';
export type PlateDefaults = {
  tareTons: number | string;
  sourceName: string;
  moisturePct: number | string;
  settlementMode: Mode;
  warehouseId?: string | null;
};

export function newTicket(businessDate: string) {
  return {
    businessDate,
    plateNo: '',
    sourceName: '',
    grossTons: '',
    tareTons: '',
    moisturePct: '18',
    settlementMode: 'disposal_fee' as Mode,
    unitPrice: '0',
    warehouseId: '',
    skuId: '',
    autoSettlement: true,
    notes: '',
  };
}
type Ticket = ReturnType<typeof newTicket>;

// Only an explicit "save and next" carries shared trip details forward.
export function nextTruck(previous: Ticket): Ticket {
  return {
    ...newTicket(previous.businessDate),
    sourceName: previous.sourceName,
    warehouseId: previous.warehouseId,
    skuId: previous.skuId,
    moisturePct: previous.moisturePct,
    settlementMode: previous.settlementMode,
  };
}

// A plate is a suggestion. A manually selected source also owns its pricing
// direction and moisture defaults, even when the history response comes late.
export function applyPlate(
  current: Ticket,
  initial: Ticket,
  touched: ReadonlySet<string>,
  plateNo: string,
  match: PlateDefaults | undefined,
  warehouses: readonly { id: string }[],
): Ticket {
  const sourceEdited = touched.has('sourceName');
  const warehouseId = match?.warehouseId;
  return {
    ...current,
    plateNo,
    sourceName: sourceEdited
      ? current.sourceName
      : match?.sourceName || initial.sourceName,
    tareTons: touched.has('tareTons')
      ? current.tareTons
      : String(match?.tareTons ?? initial.tareTons),
    moisturePct:
      sourceEdited || touched.has('moisturePct')
        ? current.moisturePct
        : String(match?.moisturePct ?? initial.moisturePct),
    settlementMode:
      sourceEdited || touched.has('settlementMode')
        ? current.settlementMode
        : (match?.settlementMode ?? initial.settlementMode),
    warehouseId: touched.has('warehouseId')
      ? current.warehouseId
      : warehouseId && warehouses.some((w) => w.id === warehouseId)
        ? warehouseId
        : initial.warehouseId,
    unitPrice:
      sourceEdited || touched.has('unitPrice') ? current.unitPrice : '0',
  };
}

export function ticketWeights(grossText: string, tareText: string) {
  const gross = Number(grossText);
  const tare = Number(tareText);
  const grossValid = Number.isFinite(gross) && gross > 0;
  const tareValid =
    tareText.trim() !== '' &&
    Number.isFinite(tare) &&
    tare >= 0 &&
    (!grossValid || tare < gross);
  return {
    gross,
    tare,
    grossValid,
    tareValid,
    weightsValid: grossValid && tareValid,
  };
}
