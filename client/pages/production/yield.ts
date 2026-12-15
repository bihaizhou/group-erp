import type { ProductionUnitMaterial, ShiftReport } from './model.js';

export function computeShiftYieldMetrics(
  row: Pick<
    ShiftReport,
    'processedQuantity' | 'metalQuantity' | 'sandQuantity'
  >,
) {
  const feedstockTons = Number(row.processedQuantity);
  const metalTons = Number(row.metalQuantity);
  const sandTons = Number(row.sandQuantity);
  const gap = Number((feedstockTons - metalTons - sandTons).toFixed(6));
  return {
    feedstockTons,
    metalTons,
    sandTons,
    gap,
    recoveryPct: feedstockTons > 0 ? (metalTons / feedstockTons) * 100 : null,
    sandPct: feedstockTons > 0 ? (sandTons / feedstockTons) * 100 : null,
  };
}

// Confirmed reports retain their totals when the production setup changes.
export function previewShift(
  materials: ProductionUnitMaterial[],
  drafts: Record<string, { quantity: string }>,
) {
  let feed = 0,
    metal = 0,
    sand = 0;
  for (const m of materials) {
    const qty = Number(drafts[m.skuId]?.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (m.role === 'feedstock') feed += qty;
    const type =
      m.outputType ??
      (m.role === 'product' ? 'metal' : m.role === 'byproduct' ? 'sand' : null);
    if (type === 'metal') metal += qty;
    if (type === 'sand') sand += qty;
  }
  return computeShiftYieldMetrics({
    processedQuantity: String(feed),
    metalQuantity: String(metal),
    sandQuantity: String(sand),
  });
}
