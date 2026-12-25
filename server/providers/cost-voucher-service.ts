import type { DatabaseManager } from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';
import { randomUUID } from 'node:crypto';
import {
  calcIncludedTaxCents,
  divideMoneyByTonsToCents,
  formatMoney,
  formatTons,
  moneyNumber,
  multiplyQtyPriceToCents,
  parseScaled,
  toCents,
  toMilliTons,
  tonsNumber,
} from './decimal.js';
import { computeFinanceSummarySql } from './finance-analytics.js';
import {
  accountingPeriodPattern,
  recordFinanceAudit,
} from './finance-governance.js';
import { lockSlagPeriod } from './slag-pricing.js';
import {
  extractSqlRows,
  findAllChunked,
  numericCastExpr,
  resolveSqlTable,
  type RawSqlClient,
} from './sql-helpers.js';

type Row = Record<string, unknown>;

export function voucherMonthEnd(period: string) {
  if (!accountingPeriodPattern.test(period)) {
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'finance',
      reason: 'INVALID_PERIOD',
      message: '会计期间无效。',
    });
  }
  const date = new Date(period + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

export function jointCostWeights(
  lines: { sku: string; unit: string; quantity: bigint; price?: string }[],
) {
  const missing = lines
    .filter((l) => !l.price || toCents(l.price) <= 0n)
    .map((l) => l.sku);
  if (missing.length && new Set(lines.map((l) => l.unit)).size > 1) {
    throw new ApiError({
      status: 'ABORTED',
      domain: 'finance',
      reason: 'MIXED_COST_UNITS',
      message: '产出单位不同，需补齐参考价后再分摊。',
    });
  }
  return {
    missing,
    weights: lines.map((l) =>
      missing.length ? l.quantity : l.quantity * toCents(l.price),
    ),
  };
}

const text = (v: unknown) =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : '';

export interface MovingAverageSkuCost {
  skuId: string;
  skuCode: string;
  skuName: string;
  unitName: string;
  inboundQty: number;
  inboundCost: number;
  outboundQty: number;
  outboundCost: number;
  endingQty: number;
  endingAvgUnitCost: number;
  endingValue: number;
}

export interface IssueCostBucket {
  accountCode: string;
  accountName: string;
  amount: string;
  amountCents?: bigint;
}

export interface MovingAverageCostReport {
  subjectId: string;
  period: string | null;
  items: MovingAverageSkuCost[];
  purchaseReturnCount: number;
  allocation: {
    date: string;
    basis: 'quantity' | 'market';
    missing: string[];
  }[];
  totals: {
    periodSalesCost: number;
    periodIssueCost: number;
    periodIssueCostByAccount?: IssueCostBucket[];
    periodPurchaseReturnCost?: number;
    inboundCost: number;
    wipTransferCost?: number;
    outboundCost: number;
    periodOutboundCost?: number;
    endingValue: number;
  };
}

export interface CostMovementEvent {
  skuId: string;
  occurredOn: string;
  direction: 'in' | 'out';
  quantityMilli: bigint;
  /** Exact inbound total cost in cents; ignored for outbound (derived from moving average). */
  inboundCostCents?: bigint;
}

/**
 * Pure chronological Moving Weighted Average (移动加权平均法) engine.
 * Every inbound updates running average unit cost = totalValue / totalQty;
 * every outbound consumes at the prevailing moving average unit cost.
 */
export function runMovingWeightedAverage(
  events: readonly CostMovementEvent[],
): Map<
  string,
  {
    inboundQtyMilli: bigint;
    inboundCostCents: bigint;
    outboundQtyMilli: bigint;
    outboundCostCents: bigint;
    endingQtyMilli: bigint;
    endingValueCents: bigint;
    endingAvgUnitCostCents: bigint;
  }
> {
  const sorted = [...events].sort((a, b) => {
    const d = a.occurredOn.localeCompare(b.occurredOn);
    if (d !== 0) return d;
    // Process inbounds before outbounds on the same business date
    return a.direction === b.direction ? 0 : a.direction === 'in' ? -1 : 1;
  });

  const state = new Map<
    string,
    {
      inboundQtyMilli: bigint;
      inboundCostCents: bigint;
      outboundQtyMilli: bigint;
      outboundCostCents: bigint;
      endingQtyMilli: bigint;
      endingValueCents: bigint;
      endingAvgUnitCostCents: bigint;
    }
  >();

  for (const ev of sorted) {
    if (ev.quantityMilli <= 0n) continue;
    const cur = state.get(ev.skuId) ?? {
      inboundQtyMilli: 0n,
      inboundCostCents: 0n,
      outboundQtyMilli: 0n,
      outboundCostCents: 0n,
      endingQtyMilli: 0n,
      endingValueCents: 0n,
      endingAvgUnitCostCents: 0n,
    };

    if (ev.direction === 'in') {
      const addCost = ev.inboundCostCents ?? 0n;
      cur.inboundQtyMilli += ev.quantityMilli;
      cur.inboundCostCents += addCost;
      cur.endingQtyMilli += ev.quantityMilli;
      cur.endingValueCents += addCost;
      cur.endingAvgUnitCostCents =
        cur.endingQtyMilli > 0n
          ? divideMoneyByTonsToCents(cur.endingValueCents, cur.endingQtyMilli)
          : 0n;
    } else {
      const unitCostCents = cur.endingAvgUnitCostCents;
      const outCostCents =
        cur.endingQtyMilli > 0n && ev.quantityMilli >= cur.endingQtyMilli
          ? cur.endingValueCents
          : multiplyQtyPriceToCents(
              formatTons(ev.quantityMilli),
              formatMoney(unitCostCents),
            );
      cur.outboundQtyMilli += ev.quantityMilli;
      cur.outboundCostCents += outCostCents;
      cur.endingQtyMilli =
        cur.endingQtyMilli > ev.quantityMilli
          ? cur.endingQtyMilli - ev.quantityMilli
          : 0n;
      cur.endingValueCents =
        cur.endingValueCents > outCostCents
          ? cur.endingValueCents - outCostCents
          : 0n;
      cur.endingAvgUnitCostCents =
        cur.endingQtyMilli > 0n
          ? divideMoneyByTonsToCents(cur.endingValueCents, cur.endingQtyMilli)
          : unitCostCents;
    }

    state.set(ev.skuId, cur);
  }

  return state;
}

const EXTERNAL_INBOUND_KINDS = new Set([
  'purchaseReceipt',
  'initial',
  'initialization',
  'otherReceipt',
  'returnReceipt',
]);

const EXTERNAL_OUTBOUND_KINDS = new Set([
  'salesShipment',
  'issue',
  'loss',
  'purchaseReturn',
  'materialIssue',
  'otherIssue',
  'scrapIssue',
]);

const APPROVED_SALES_ORDER_STATUSES = new Set([
  'approved',
  'inExecution',
  'partiallyFulfilled',
  'fulfilled',
  'completed',
  'closed',
]);

const DEFAULT_ISSUE_ACCOUNT = {
  accountCode: '6602',
  accountName: '管理费用-日常及外协费用',
} as const;

/**
 * Computes live Moving Weighted Average inventory cost report for a project
 * company up through the target accounting period (or all dates).
 *
 * Implements CAS-1 manufacturing cost absorption for slag disposal:
 * feedstock & auxiliary materials consumed via `productionIssue` transfer their
 * moving-average cost into a WIP cost pool, which is absorbed by finished
 * outputs (`productionReceipt`: crushed iron, iron powder, aluminum, copper sand,
 * eco-sand) weighted by relative market reference value (or output tonnage).
 */
export async function computeMovingWeightedCostReport(
  database: DatabaseManager,
  subjectId: string,
  period?: string | null,
): Promise<MovingAverageCostReport> {
  const startDate = period ? `${period}-01` : null;
  const endDate = period ? voucherMonthEnd(period) : null;

  const [
    docs,
    docLines,
    movements,
    purchaseOrders,
    poLines,
    salesOrders,
    salesOrderLines,
    priceLists,
    weighbills,
    issueRequests,
    issuePurposes,
    skus,
    measureUnits,
  ] = await Promise.all([
    findAllChunked(
      database,
      'stockDocuments',
      { subjectId, status: 'posted' },
      500,
      true,
    ),
    findAllChunked(database, 'stockDocumentLines', { subjectId }, 500, true),
    findAllChunked(database, 'stockMovements', { subjectId }, 500, true),
    findAllChunked(database, 'purchaseOrders', { subjectId }, 500, true),
    findAllChunked(database, 'purchaseOrderLines', { subjectId }, 500, true),
    findAllChunked(database, 'salesOrders', { subjectId }, 500, true),
    findAllChunked(database, 'salesOrderLines', { subjectId }, 500, true),
    findAllChunked(database, 'salesPriceLists', { subjectId }, 500, true),
    findAllChunked(database, 'prdSlagWeighbills', { subjectId }, 500, true),
    findAllChunked(database, 'materialIssueRequests', { subjectId }, 500, true),
    findAllChunked(database, 'materialIssuePurposes', { subjectId }, 500, true),
    findAllChunked(database, 'materialSkus', undefined, 500, true),
    findAllChunked(database, 'measureUnits', undefined, 500, true),
  ]);

  const unitMap = new Map(
    measureUnits.map((u) => [text(u.id), text(u.name) || text(u.code)]),
  );
  const skuMap = new Map(
    skus.map((s) => [
      text(s.id),
      {
        code: text(s.code),
        name: text(s.name),
        baseUnitId: text(s.baseUnitId),
        unitName: unitMap.get(text(s.baseUnitId)) || '吨',
      },
    ]),
  );

  // Build PO tax-rate and cost-price lookups strictly scoped to this company
  const poTaxRateByOrderId = new Map<string, string>();
  for (const po of purchaseOrders) {
    if (po.subjectId && text(po.subjectId) !== subjectId) continue;
    const rateScaled = parseScaled(po.taxRate, 2);
    if (text(po.id) && rateScaled > 0n && rateScaled <= 5000n) {
      poTaxRateByOrderId.set(text(po.id), text(po.taxRate).trim());
    }
  }
  const poLinePrice = new Map<string, string>();
  const poLineOrderId = new Map<string, string>();
  const skuLatestCostPrice = new Map<string, string>();
  for (const pl of poLines) {
    if (pl.subjectId && text(pl.subjectId) !== subjectId) continue;
    const lineId = text(pl.id);
    if (lineId && text(pl.orderId)) {
      poLineOrderId.set(lineId, text(pl.orderId));
    }
    const up = text(pl.unitPrice);
    if (up && toCents(up) > 0n) {
      poLinePrice.set(lineId, up);
      if (text(pl.skuId)) skuLatestCostPrice.set(text(pl.skuId), up);
    }
  }
  const netOfTaxCents = (inclusiveCents: bigint, taxRate?: string): bigint => {
    if (!taxRate || inclusiveCents <= 0n) return inclusiveCents;
    const taxCents = calcIncludedTaxCents(formatMoney(inclusiveCents), taxRate);
    return taxCents > 0n && taxCents < inclusiveCents
      ? inclusiveCents - taxCents
      : inclusiveCents;
  };
  const wbByDocId = new Map<string, Row>();
  for (const wb of weighbills) {
    if (wb.subjectId && text(wb.subjectId) !== subjectId) continue;
    if (text(wb.status) === 'void') continue;
    if (text(wb.stockDocumentId)) wbByDocId.set(text(wb.stockDocumentId), wb);
    if (
      text(wb.settlementMode) === 'purchase_cost' &&
      text(wb.skuId) &&
      toCents(wb.unitPrice) > 0n
    ) {
      skuLatestCostPrice.set(text(wb.skuId), text(wb.unitPrice));
    }
  }

  // Requisition purpose -> default GL expense account mapping strictly scoped to this company
  const issueRequestById = new Map<string, Row>();
  for (const req of issueRequests) {
    if (req.subjectId && text(req.subjectId) !== subjectId) continue;
    if (text(req.id)) issueRequestById.set(text(req.id), req);
  }
  const issuePurposeById = new Map<string, Row>();
  for (const purpose of issuePurposes) {
    if (purpose.subjectId && text(purpose.subjectId) !== subjectId) continue;
    if (text(purpose.id)) issuePurposeById.set(text(purpose.id), purpose);
  }
  const resolveIssueAccount = (
    doc: Row,
    line: Row,
  ): { accountCode: string; accountName: string } => {
    const reqId = text(line.issueRequestId) || text(doc.issueRequestId);
    const req = reqId ? issueRequestById.get(reqId) : undefined;
    const purposeId = text(req?.purposeId);
    const purpose = purposeId ? issuePurposeById.get(purposeId) : undefined;
    const code = text(purpose?.glAccountCode).trim();
    if (!code) return { ...DEFAULT_ISSUE_ACCOUNT };
    const name =
      text(purpose?.glAccountName).trim() ||
      text(purpose?.name).trim() ||
      DEFAULT_ISSUE_ACCOUNT.accountName;
    return { accountCode: code, accountName: name };
  };

  // Joint-product relative sales value reference pricing strictly scoped to this company:
  // 1) Actual realized sales average from approved CNY sales orders on/before date
  //    (preferring same YYYY-MM period, then latest approved order on/before date)
  // 2) Mean active CNY salesPriceList effective on date
  // 3) Fallback to latest approved CNY sales order within the reporting cutoff, else tonnage
  const approvedSalesOrderById = new Map<string, { occurredOn: string }>();
  for (const so of salesOrders) {
    if (text(so.subjectId) !== subjectId) continue;
    if (!APPROVED_SALES_ORDER_STATUSES.has(text(so.status))) continue;
    if (so.currency && text(so.currency) !== 'CNY') continue;
    const soId = text(so.id);
    const occ = text(so.occurredOn).slice(0, 10);
    if (soId && occ) approvedSalesOrderById.set(soId, { occurredOn: occ });
  }
  type RealizedSaleObs = {
    occurredOn: string;
    qtyMilli: bigint;
    lineValueCents: bigint;
    unitPriceCents: bigint;
  };
  const realizedSalesBySku = new Map<string, RealizedSaleObs[]>();
  for (const sol of salesOrderLines) {
    if (text(sol.subjectId) !== subjectId) continue;
    if (text(sol.status) === 'cancelled') continue;
    const order = approvedSalesOrderById.get(text(sol.orderId));
    if (!order) continue;
    const sku = text(sol.skuId);
    const unitPriceCents = toCents(sol.unitPrice);
    if (!sku || unitPriceCents <= 0n) continue;
    const orderQtyMilli = toMilliTons(sol.quantity);
    const baseQtyMilli = toMilliTons(sol.baseQuantity ?? sol.quantity);
    const qtyMilli =
      orderQtyMilli > 0n && baseQtyMilli > 0n ? baseQtyMilli : 0n;
    const lineValueCents =
      qtyMilli > 0n
        ? multiplyQtyPriceToCents(
            formatTons(orderQtyMilli),
            text(sol.unitPrice),
          )
        : 0n;
    const list = realizedSalesBySku.get(sku) ?? [];
    list.push({
      occurredOn: order.occurredOn,
      qtyMilli,
      lineValueCents,
      unitPriceCents,
    });
    realizedSalesBySku.set(sku, list);
  }
  const weightedAvgSalesPrice = (
    obsList: readonly RealizedSaleObs[],
  ): string | undefined => {
    if (obsList.length === 0) return undefined;
    let totalVal = 0n;
    let totalQty = 0n;
    for (const o of obsList) {
      if (o.qtyMilli > 0n && o.lineValueCents > 0n) {
        totalVal += o.lineValueCents;
        totalQty += o.qtyMilli;
      }
    }
    if (totalQty > 0n) {
      const avgCents = divideMoneyByTonsToCents(totalVal, totalQty);
      if (avgCents > 0n) return formatMoney(avgCents);
    }
    let sumPrice = 0n;
    for (const o of obsList) sumPrice += o.unitPriceCents;
    const count = BigInt(obsList.length);
    const meanCents = (sumPrice + count / 2n) / count;
    return meanCents > 0n ? formatMoney(meanCents) : undefined;
  };
  const skuLatestSalePrice = new Map<string, string>();
  for (const [sku, obsList] of realizedSalesBySku.entries()) {
    const withinCutoff = obsList.filter(
      (o) => !endDate || o.occurredOn <= endDate,
    );
    if (withinCutoff.length === 0) continue;
    let latestDate = '';
    for (const o of withinCutoff) {
      if (o.occurredOn > latestDate) latestDate = o.occurredOn;
    }
    const latestPrice = weightedAvgSalesPrice(
      withinCutoff.filter((o) => o.occurredOn === latestDate),
    );
    if (latestPrice) skuLatestSalePrice.set(sku, latestPrice);
  }

  const marketPrices = new Map<string, Row[]>();
  for (const pl of priceLists) {
    if (
      text(pl.subjectId) !== subjectId ||
      text(pl.status) !== 'active' ||
      (pl.currency && pl.currency !== 'CNY') ||
      !pl.skuId ||
      toCents(pl.unitPrice) <= 0n
    )
      continue;
    const sku = text(pl.skuId);
    const ranges = marketPrices.get(sku) ?? [];
    ranges.push(pl);
    marketPrices.set(sku, ranges);
  }
  function referencePrice(sku: string, date: string): string | undefined {
    // 1) Actual realized sales average from approved orders on/before date
    const eligibleSales = (realizedSalesBySku.get(sku) ?? []).filter(
      (o) => o.occurredOn <= date,
    );
    if (eligibleSales.length > 0) {
      const ym = date.slice(0, 7);
      const samePeriod = eligibleSales.filter(
        (o) => o.occurredOn.slice(0, 7) === ym,
      );
      if (samePeriod.length > 0) {
        const p = weightedAvgSalesPrice(samePeriod);
        if (p) return p;
      }
      let latestDate = '';
      for (const o of eligibleSales) {
        if (o.occurredOn > latestDate) latestDate = o.occurredOn;
      }
      const p = weightedAvgSalesPrice(
        eligibleSales.filter((o) => o.occurredOn === latestDate),
      );
      if (p) return p;
    }

    // 2) Mean unit price across active valid customer price lists effective on date
    const valid = (marketPrices.get(sku) ?? []).filter(
      (p) =>
        text(p.effectiveFrom).slice(0, 10) <= date &&
        (!p.effectiveTo || text(p.effectiveTo).slice(0, 10) >= date),
    );
    if (valid.length > 0) {
      let sumCents = 0n;
      for (const p of valid) sumCents += toCents(p.unitPrice);
      const count = BigInt(valid.length);
      const meanCents = (sumCents + count / 2n) / count;
      if (meanCents > 0n) return formatMoney(meanCents);
    }

    // 3) Fallback to latest approved sale within cutoff (else tonnage)
    return skuLatestSalePrice.get(sku);
  }

  const docById = new Map<string, Row>();
  const reversedDocIds = new Set<string>();
  for (const d of docs) {
    const occ = text(d.occurredOn);
    if (endDate && occ > endDate) continue;
    docById.set(text(d.id), d);
    if (d.kind === 'reversal' && d.originalDocumentId) {
      reversedDocIds.add(text(d.originalDocumentId));
    }
  }
  for (const line of docLines) {
    if (text(line.status) === 'cancelled') continue;
    const doc = docById.get(text(line.documentId));
    if (doc?.kind === 'reversal' && line.originalDocumentId) {
      reversedDocIds.add(text(line.originalDocumentId));
    }
  }
  let purchaseReturnCount = 0;
  for (const d of docById.values()) {
    const occ = text(d.occurredOn);
    if (
      d.kind === 'purchaseReturn' &&
      !reversedDocIds.has(text(d.id)) &&
      (!startDate || occ >= startDate)
    ) {
      purchaseReturnCount++;
    }
  }

  // Index signed stockMovements by documentLineId so reversals, countAdjustments,
  // and transferDiscrepancies derive true physical stock delta instead of doc.direction.
  const netDeltaByLineId = new Map<string, bigint>();
  const docsWithMovements = new Set<string>();
  for (const m of movements) {
    const docId = text(m.documentId);
    const lineId = text(m.documentLineId);
    if (!docId || !lineId || !docById.has(docId)) continue;
    docsWithMovements.add(docId);
    const prev = netDeltaByLineId.get(lineId) ?? 0n;
    netDeltaByLineId.set(lineId, prev + toMilliTons(m.deltaQuantity));
  }

  // A returned item restores the amount removed by its source, even when
  // inventory has subsequently been received at a different unit price.
  type StagedLine = {
    lineId: string;
    originalLineId: string;
    orderKey: string;
    skuId: string;
    occurredOn: string;
    kind: string;
    stage: 'ext_in' | 'prod_out' | 'prod_in' | 'ext_out' | 'linked';
    quantityMilli: bigint;
    quantityMicro: bigint;
    explicitCostCents?: bigint;
    issueAccount?: { accountCode: string; accountName: string };
  };

  const byDate = new Map<string, StagedLine[]>();
  for (const line of docLines) {
    if (text(line.status) === 'cancelled') continue;
    const docId = text(line.documentId);
    const doc = docById.get(docId);
    if (!doc) continue;
    const kind = text(doc.kind);
    // Internal company transfers move stock between two warehouses without changing company cost
    if (
      kind === 'transferDispatch' ||
      kind === 'transferReceipt' ||
      kind === 'qualityTransfer'
    ) {
      continue;
    }
    const skuId = text(line.skuId);
    const rawQty = line.baseQuantity ?? line.quantity;
    let qtyMilli = toMilliTons(rawQty);
    const qtyMicro = parseScaled(rawQty, 6);
    if (!skuId || (qtyMilli <= 0n && qtyMicro <= 0n)) continue;
    const occurredOn = text(doc.occurredOn);
    const dir = text(doc.direction);

    let stage: StagedLine['stage'] | null = null;
    let explicitCostCents: bigint | undefined;

    const originalKind = text(
      docById.get(text(line.originalDocumentId ?? doc.originalDocumentId))
        ?.kind,
    );
    if (
      kind === 'issueReturn' ||
      kind === 'salesReturn' ||
      (kind === 'reversal' &&
        [
          'issue',
          'salesShipment',
          'issueReturn',
          'salesReturn',
          'purchaseReturn',
        ].includes(originalKind))
    ) {
      stage = 'linked';
    } else if (kind === 'productionIssue') {
      stage = 'prod_out';
    } else if (kind === 'productionReceipt') {
      const wb = wbByDocId.get(docId);
      if (wb) {
        // Weighbill raw-slag receipt is external raw-material intake, not workshop output
        stage = 'ext_in';
        if (text(wb.settlementMode) === 'purchase_cost') {
          const grossCents = toCents(wb.amount);
          const wbTaxCents =
            toCents(wb.taxAmount) > 0n
              ? toCents(wb.taxAmount)
              : calcIncludedTaxCents(formatMoney(grossCents), wb.taxRate);
          explicitCostCents =
            wbTaxCents > 0n && wbTaxCents < grossCents
              ? grossCents - wbTaxCents
              : grossCents;
        } else {
          explicitCostCents = 0n;
        }
      } else {
        stage = 'prod_in';
        const explicitPrice = text(line.unitPrice).trim();
        if (explicitPrice && toCents(explicitPrice) > 0n) {
          explicitCostCents = multiplyQtyPriceToCents(
            formatTons(qtyMilli),
            explicitPrice,
          );
        }
      }
    } else if (
      kind === 'countAdjustment' ||
      kind === 'reversal' ||
      kind === 'transferDiscrepancy'
    ) {
      const lineId = text(line.id);
      if (docsWithMovements.has(docId) && lineId) {
        const netDelta = netDeltaByLineId.get(lineId) ?? 0n;
        if (netDelta === 0n) continue;
        qtyMilli = netDelta > 0n ? netDelta : -netDelta;
        if (netDelta > 0n) {
          stage = 'ext_in';
          const unitPrice =
            text(line.unitPrice).trim() ||
            poLinePrice.get(text(line.purchaseOrderLineId)) ||
            skuLatestCostPrice.get(skuId) ||
            '0';
          explicitCostCents = multiplyQtyPriceToCents(
            formatTons(qtyMilli),
            unitPrice,
          );
        } else {
          stage = 'ext_out';
        }
      } else if (
        (kind === 'countAdjustment' || kind === 'reversal') &&
        dir === 'inbound'
      ) {
        stage = 'ext_in';
        const unitPrice =
          text(line.unitPrice).trim() ||
          poLinePrice.get(text(line.purchaseOrderLineId)) ||
          skuLatestCostPrice.get(skuId) ||
          '0';
        explicitCostCents = multiplyQtyPriceToCents(
          formatTons(qtyMilli),
          unitPrice,
        );
      } else if (dir === 'outbound') {
        stage = 'ext_out';
      }
    } else if (EXTERNAL_INBOUND_KINDS.has(kind)) {
      stage = 'ext_in';
      const explicitLinePrice = text(line.unitPrice).trim();
      const unitPrice =
        explicitLinePrice ||
        poLinePrice.get(text(line.purchaseOrderLineId)) ||
        skuLatestCostPrice.get(skuId) ||
        '0';
      const inclusiveCents = multiplyQtyPriceToCents(
        formatTons(qtyMilli),
        unitPrice,
      );
      if (kind === 'purchaseReceipt') {
        const poId =
          text(line.purchaseOrderId) ||
          text(doc.purchaseOrderId) ||
          poLineOrderId.get(text(line.purchaseOrderLineId)) ||
          '';
        explicitCostCents = netOfTaxCents(
          inclusiveCents,
          poId ? poTaxRateByOrderId.get(poId) : undefined,
        );
      } else {
        explicitCostCents = inclusiveCents;
      }
    } else if (EXTERNAL_OUTBOUND_KINDS.has(kind)) {
      stage = 'ext_out';
    }

    if (!stage) continue;
    const bucket = byDate.get(occurredOn) ?? [];
    bucket.push({
      lineId: text(line.id),
      originalLineId: text(line.originalLineId),
      orderKey: `${text(doc.postedAt || doc.createdAt)}|${docId}|${text(line.id)}`,
      kind,
      skuId,
      occurredOn,
      stage,
      quantityMilli: qtyMilli,
      quantityMicro: qtyMicro,
      explicitCostCents,
      ...(kind === 'issue'
        ? { issueAccount: resolveIssueAccount(doc, line) }
        : {}),
    });
    byDate.set(occurredOn, bucket);
  }

  const state = new Map<
    string,
    {
      inboundQtyMilli: bigint;
      inboundCostCents: bigint;
      outboundQtyMilli: bigint;
      outboundCostCents: bigint;
      endingQtyMilli: bigint;
      endingValueCents: bigint;
      endingAvgUnitCostCents: bigint;
    }
  >();

  const ensureSku = (skuId: string) => {
    let cur = state.get(skuId);
    if (!cur) {
      cur = {
        inboundQtyMilli: 0n,
        inboundCostCents: 0n,
        outboundQtyMilli: 0n,
        outboundCostCents: 0n,
        endingQtyMilli: 0n,
        endingValueCents: 0n,
        endingAvgUnitCostCents: 0n,
      };
      state.set(skuId, cur);
    }
    return cur;
  };

  const applyIn = (skuId: string, qtyMilli: bigint, addCostCents: bigint) => {
    const cur = ensureSku(skuId);
    cur.inboundQtyMilli += qtyMilli;
    cur.inboundCostCents += addCostCents;
    cur.endingQtyMilli += qtyMilli;
    cur.endingValueCents += addCostCents;
    cur.endingAvgUnitCostCents =
      cur.endingQtyMilli > 0n
        ? divideMoneyByTonsToCents(cur.endingValueCents, cur.endingQtyMilli)
        : 0n;
  };

  const applyOut = (
    skuId: string,
    qtyMilli: bigint,
    exactCost?: bigint,
  ): bigint => {
    const cur = ensureSku(skuId);
    const unitCostCents = cur.endingAvgUnitCostCents;
    const outCostCents =
      exactCost ??
      (cur.endingQtyMilli > 0n && qtyMilli >= cur.endingQtyMilli
        ? cur.endingValueCents
        : multiplyQtyPriceToCents(
            formatTons(qtyMilli),
            formatMoney(unitCostCents),
          ));
    cur.outboundQtyMilli += qtyMilli;
    cur.outboundCostCents += outCostCents;
    cur.endingQtyMilli =
      cur.endingQtyMilli > qtyMilli ? cur.endingQtyMilli - qtyMilli : 0n;
    cur.endingValueCents =
      cur.endingValueCents > outCostCents
        ? cur.endingValueCents - outCostCents
        : 0n;
    cur.endingAvgUnitCostCents =
      cur.endingQtyMilli > 0n
        ? divideMoneyByTonsToCents(cur.endingValueCents, cur.endingQtyMilli)
        : unitCostCents;
    return outCostCents;
  };

  let externalInboundTotal = 0n;
  let wipTransferTotal = 0n;
  let externalOutboundTotal = 0n;
  const allocation: MovingAverageCostReport['allocation'] = [];
  let periodSalesCost = 0n;
  let periodIssueCost = 0n;
  const periodIssueByAccount = new Map<
    string,
    { accountCode: string; accountName: string; cents: bigint }
  >();
  const addPeriodIssueBucket = (
    accountCode: string,
    accountName: string,
    delta: bigint,
  ) => {
    const code = accountCode || DEFAULT_ISSUE_ACCOUNT.accountCode;
    const existing = periodIssueByAccount.get(code);
    if (existing) {
      existing.cents += delta;
    } else {
      periodIssueByAccount.set(code, {
        accountCode: code,
        accountName: accountName || DEFAULT_ISSUE_ACCOUNT.accountName,
        cents: delta,
      });
    }
  };
  let periodPurchaseReturnCost = 0n;
  let periodOutboundTotal = 0n;
  let unabsorbedWipPoolCents = 0n;

  type SourceCost = {
    skuId: string;
    kind: 'salesShipment' | 'issue' | 'purchaseReturn';
    quantity: bigint;
    cost: bigint;
    restored: bigint;
    restoredCost: bigint;
    accountCode?: string;
    accountName?: string;
    parent?: SourceCost;
  };
  const sources = new Map<string, SourceCost>();
  const invalidReturn = (): never => {
    throw new ApiError({
      status: 'ABORTED',
      domain: 'finance',
      reason: 'INVALID_COST_RETURN',
      message:
        '退回或冲销数量与原出库行不一致，请核对原单、业务日期和基本单位。',
    });
  };
  const applyLinked = (e: StagedLine, source: SourceCost) => {
    const qty = e.quantityMicro;
    if (
      source.skuId !== e.skuId ||
      (e.kind === 'salesReturn' && source.kind !== 'salesShipment') ||
      (e.kind === 'issueReturn' && source.kind !== 'issue') ||
      qty <= 0n ||
      qty + source.restored > source.quantity
    )
      invalidReturn();
    // Allocate from the remaining cents so the final return takes the exact
    // balance, even after an earlier partial return has been reversed.
    const remaining = source.quantity - source.restored;
    const cost =
      ((source.cost - source.restoredCost) * qty + remaining / 2n) / remaining;
    source.restored += qty;
    source.restoredCost += cost;
    if (source.parent) {
      // Reversing a posted return removes those same units and releases the
      // corresponding allowance on the original line for another return.
      if (e.kind !== 'reversal' || qty !== source.quantity) invalidReturn();
      source.parent.restored -= qty;
      source.parent.restoredCost -= cost;
      applyOut(e.skuId, e.quantityMilli, cost);
      externalOutboundTotal += cost;
    } else {
      applyIn(e.skuId, e.quantityMilli, cost);
      externalInboundTotal += cost;
      sources.set(e.lineId, {
        skuId: e.skuId,
        kind: source.kind,
        quantity: qty,
        cost,
        restored: 0n,
        restoredCost: 0n,
        accountCode: source.accountCode,
        accountName: source.accountName,
        parent: source,
      });
    }
    if (!startDate || e.occurredOn >= startDate) {
      const delta = source.parent ? cost : -cost;
      if (source.kind === 'salesShipment') periodSalesCost += delta;
      else if (source.kind === 'purchaseReturn')
        periodPurchaseReturnCost += delta;
      else {
        periodIssueCost += delta;
        addPeriodIssueBucket(
          source.accountCode ?? DEFAULT_ISSUE_ACCOUNT.accountCode,
          source.accountName ?? DEFAULT_ISSUE_ACCOUNT.accountName,
          delta,
        );
      }
      periodOutboundTotal += delta;
    }
  };

  const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b));
  for (const date of sortedDates) {
    const entries = byDate.get(date)!;

    // Prior-day sources are available before use. Same-day returns wait for
    // their own outbound cost, independent of the database's row order.
    const waiting = new Map<string, StagedLine[]>();
    for (const e of entries) {
      if (e.stage !== 'linked') continue;
      const lines = waiting.get(e.originalLineId) ?? [];
      lines.push(e);
      waiting.set(e.originalLineId, lines);
    }
    const restore = (lineId: string) => {
      const source = sources.get(lineId);
      const pending = waiting.get(lineId);
      if (!source || !pending) return;
      waiting.delete(lineId);
      pending.sort((a, b) => {
        const aRev = waiting.has(a.lineId) ? 0 : 1;
        const bRev = waiting.has(b.lineId) ? 0 : 1;
        return aRev - bRev || a.orderKey.localeCompare(b.orderKey);
      });
      for (const line of pending) {
        applyLinked(line, source);
        restore(line.lineId);
      }
    };
    for (const lineId of waiting.keys()) restore(lineId);

    // 1. External inbounds first so raw materials / spares establish unit cost
    for (const e of entries) {
      if (e.stage !== 'ext_in') continue;
      const cost = e.explicitCostCents ?? 0n;
      applyIn(e.skuId, e.quantityMilli, cost);
      externalInboundTotal += cost;
    }

    // 2. Workshop feedstock & auxiliary consumption (`productionIssue`) -> WIP pool
    for (const e of entries) {
      if (e.stage !== 'prod_out') continue;
      const consumedCost = applyOut(e.skuId, e.quantityMilli);
      unabsorbedWipPoolCents += consumedCost;
    }

    // 3. Finished-goods production receipts (`productionReceipt`) absorb WIP pool
    const prodIns = entries.filter((e) => e.stage === 'prod_in');
    if (prodIns.length > 0) {
      const needAlloc = prodIns.filter(
        (e) => e.explicitCostCents === undefined,
      );
      for (const e of prodIns) {
        if (e.explicitCostCents !== undefined) {
          applyIn(e.skuId, e.quantityMilli, e.explicitCostCents);
          externalInboundTotal += e.explicitCostCents;
        }
      }
      if (needAlloc.length > 0 && unabsorbedWipPoolCents > 0n) {
        const poolToAllocate = unabsorbedWipPoolCents;
        unabsorbedWipPoolCents = 0n;
        wipTransferTotal += poolToAllocate;

        // A cost pool must use one unit of measure. Never mix cents with milli-tonnes.
        needAlloc.sort((a, b) =>
          (skuMap.get(a.skuId)?.code || a.skuId).localeCompare(
            skuMap.get(b.skuId)?.code || b.skuId,
          ),
        );
        const { weights, missing } = jointCostWeights(
          needAlloc.map((e) => ({
            sku: skuMap.get(e.skuId)?.code || e.skuId,
            unit: skuMap.get(e.skuId)?.baseUnitId || e.skuId,
            quantity: e.quantityMilli,
            price: referencePrice(e.skuId, date),
          })),
        );
        allocation.push({
          date,
          basis: missing.length ? 'quantity' : 'market',
          missing,
        });
        const totalWeight = weights.reduce((acc, w) => acc + w, 0n);
        let allocatedSoFar = 0n;
        for (let i = 0; i < needAlloc.length; i++) {
          const e = needAlloc[i];
          const share =
            i === needAlloc.length - 1 || totalWeight <= 0n
              ? poolToAllocate - allocatedSoFar
              : (poolToAllocate * weights[i]) / totalWeight;
          allocatedSoFar += share;
          applyIn(e.skuId, e.quantityMilli, share);
        }
      } else {
        for (const e of needAlloc) {
          applyIn(e.skuId, e.quantityMilli, 0n);
        }
      }
    }

    // 4. External outbounds (`salesShipment`, `issue`, `loss`, `purchaseReturn`) -> COGS
    for (const e of entries) {
      if (e.stage !== 'ext_out') continue;
      const outCost = applyOut(e.skuId, e.quantityMilli);
      externalOutboundTotal += outCost;
      const issueAcct =
        e.kind === 'issue'
          ? (e.issueAccount ?? DEFAULT_ISSUE_ACCOUNT)
          : undefined;
      if (!startDate || date >= startDate) {
        if (e.kind === 'salesShipment') periodSalesCost += outCost;
        if (e.kind === 'issue') {
          periodIssueCost += outCost;
          addPeriodIssueBucket(
            issueAcct!.accountCode,
            issueAcct!.accountName,
            outCost,
          );
        }
        if (e.kind === 'purchaseReturn') periodPurchaseReturnCost += outCost;
        periodOutboundTotal += outCost;
      }
      if (
        e.lineId &&
        (e.kind === 'salesShipment' ||
          e.kind === 'issue' ||
          e.kind === 'purchaseReturn')
      ) {
        sources.set(e.lineId, {
          skuId: e.skuId,
          kind: e.kind,
          quantity: e.quantityMicro,
          cost: outCost,
          restored: 0n,
          restoredCost: 0n,
          ...(issueAcct
            ? {
                accountCode: issueAcct.accountCode,
                accountName: issueAcct.accountName,
              }
            : {}),
        });
        restore(e.lineId);
      }
    }
    if (waiting.size) invalidReturn();
  }

  // Any remaining unabsorbed WIP consumption without finished-goods receipt is expensed in cumulative COGS
  // (periodOutboundTotal tracks strictly this accounting period's outbound COGS for GL carryover)
  externalOutboundTotal += unabsorbedWipPoolCents;

  const items: MovingAverageSkuCost[] = [];
  let totalEnding = 0n;

  for (const [skuId, s] of state.entries()) {
    const meta = skuMap.get(skuId);
    totalEnding += s.endingValueCents;
    items.push({
      skuId,
      skuCode: meta?.code || skuId.slice(0, 8),
      skuName: meta?.name || '未知物料',
      unitName: meta?.unitName || '吨',
      inboundQty: tonsNumber(s.inboundQtyMilli),
      inboundCost: moneyNumber(s.inboundCostCents),
      outboundQty: tonsNumber(s.outboundQtyMilli),
      outboundCost: moneyNumber(s.outboundCostCents),
      endingQty: tonsNumber(s.endingQtyMilli),
      endingAvgUnitCost: moneyNumber(s.endingAvgUnitCostCents),
      endingValue: moneyNumber(s.endingValueCents),
    });
  }

  items.sort(
    (a, b) => b.endingValue - a.endingValue || b.inboundQty - a.inboundQty,
  );

  const periodIssueCostByAccount: IssueCostBucket[] = [
    ...periodIssueByAccount.values(),
  ]
    .filter((b) => b.cents !== 0n)
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode))
    .map((b) => ({
      accountCode: b.accountCode,
      accountName: b.accountName,
      amount: formatMoney(b.cents),
    }));

  return {
    subjectId,
    period: period ?? null,
    items,
    purchaseReturnCount,
    allocation,
    totals: {
      periodSalesCost: moneyNumber(periodSalesCost),
      periodIssueCost: moneyNumber(periodIssueCost),
      periodIssueCostByAccount,
      periodPurchaseReturnCost: moneyNumber(periodPurchaseReturnCost),
      inboundCost: moneyNumber(externalInboundTotal),
      wipTransferCost: moneyNumber(wipTransferTotal),
      outboundCost: moneyNumber(externalOutboundTotal),
      periodOutboundCost: moneyNumber(periodOutboundTotal),
      endingValue: moneyNumber(totalEnding),
    },
  };
}

export interface DoubleEntryLineDraft {
  accountCode: string;
  accountName: string;
  auxCounterparty?: string | null;
  summary: string;
  debitCents: bigint;
  creditCents: bigint;
}

export interface VoucherDraft {
  sourceType: string;
  summary: string;
  lines: DoubleEntryLineDraft[];
}

export function carryoverDraft(
  period: string,
  totals: MovingAverageCostReport['totals'],
): VoucherDraft | null {
  const sales = toCents(totals.periodSalesCost);
  const issues = toCents(totals.periodIssueCost);
  // Inventory valuation and purchase terms can differ. Do not generate
  // sales COGS, a refund or a tax reversal for an unreviewed supplier return.
  const other =
    toCents(totals.periodOutboundCost ?? totals.outboundCost) -
    sales -
    issues -
    toCents(totals.periodPurchaseReturnCost);
  const lines: DoubleEntryLineDraft[] = [];
  const pair = (
    amount: bigint,
    dr: string,
    drName: string,
    cr: string,
    crName: string,
    memo: string,
  ) => {
    if (amount === 0n) return;
    if (amount < 0n) {
      [dr, cr] = [cr, dr];
      [drName, crName] = [crName, drName];
      amount = -amount;
      memo = '退回冲减 ' + memo;
    }
    const summary = period + ' ' + memo;
    lines.push(
      {
        accountCode: dr,
        accountName: drName,
        summary,
        debitCents: amount,
        creditCents: 0n,
      },
      {
        accountCode: cr,
        accountName: crName,
        summary,
        debitCents: 0n,
        creditCents: amount,
      },
    );
  };
  pair(sales, '6401', '主营业务成本', '1405', '库存商品', '资源化产品发货成本');
  const issueBuckets = (totals.periodIssueCostByAccount ?? [])
    .map((b) => ({
      accountCode: b.accountCode || DEFAULT_ISSUE_ACCOUNT.accountCode,
      accountName: b.accountName || DEFAULT_ISSUE_ACCOUNT.accountName,
      cents: b.amountCents ?? toCents(b.amount),
    }))
    .filter((b) => b.cents !== 0n);
  if (issueBuckets.length > 0) {
    for (const bucket of issueBuckets) {
      pair(
        bucket.cents,
        bucket.accountCode,
        bucket.accountName,
        '1403.02',
        '原材料-备件及生产辅料',
        bucket.accountCode === DEFAULT_ISSUE_ACCOUNT.accountCode
          ? '一般领用，导出前复核用途及费用科目'
          : `领用成本结转（${bucket.accountName}）`,
      );
    }
  } else {
    pair(
      issues,
      DEFAULT_ISSUE_ACCOUNT.accountCode,
      DEFAULT_ISSUE_ACCOUNT.accountName,
      '1403.02',
      '原材料-备件及生产辅料',
      '一般领用，导出前复核用途及费用科目',
    );
  }
  pair(
    other,
    '6401',
    '主营业务成本',
    '1405',
    '库存商品',
    '其他非销售出库，导出前复核业务及科目',
  );
  return lines.length
    ? {
        sourceType: 'cost_carryover',
        summary: period + ' 月末出库成本分项结转',
        lines,
      }
    : null;
}

/**
 * Enforces the fundamental double-entry accounting invariant:
 * total debit MUST equal total credit and be strictly positive.
 */
export function assertVoucherBalanced(draft: VoucherDraft): {
  totalDebitCents: bigint;
  totalCreditCents: bigint;
} {
  let totalDebitCents = 0n;
  let totalCreditCents = 0n;
  for (const line of draft.lines) {
    if (line.debitCents < 0n || line.creditCents < 0n) {
      throw new ApiError({
        status: 'INVALID_ARGUMENT',
        domain: 'finance',
        reason: 'NEGATIVE_VOUCHER_LINE',
        message: '会计分录借贷金额不能为负（冲销请使用反向分录或红字凭证）。',
      });
    }
    totalDebitCents += line.debitCents;
    totalCreditCents += line.creditCents;
  }
  if (totalDebitCents <= 0n || totalDebitCents !== totalCreditCents) {
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      domain: 'finance',
      reason: 'VOUCHER_UNBALANCED',
      message: `会计凭证借贷不平：借方 ¥${formatMoney(totalDebitCents)} ≠ 贷方 ¥${formatMoney(totalCreditCents)}`,
    });
  }
  return { totalDebitCents, totalCreditCents };
}

/**
 * Generates standard CAS double-entry vouchers for a company's monthly period
 * (`YYYY-MM`) from real weighbills, payables/VAT, sales receivables/collections,
 * and moving weighted average cost carryover.
 */
export async function generatePeriodVouchers(
  database: DatabaseManager,
  subjectId: string,
  period: string,
  actorId: string,
) {
  const dateFrom = `${period}-01`;
  const dateTo = voucherMonthEnd(period);

  const [summary, costReport] = await Promise.all([
    computeFinanceSummarySql(database, { subjectId, dateFrom, dateTo }),
    computeMovingWeightedCostReport(database, subjectId, period),
  ]);

  // Fetch exact SQL sum of non-slag procurement/manual payables & their input VAT in this period
  const conn = database.connection();
  const client = await conn.client<RawSqlClient>();
  const fp = resolveSqlTable(conn, 'finPayables', [
    'subjectId',
    'businessDate',
    'status',
    'direction',
    'sourceType',
    'amount',
    'taxAmount',
  ]);
  const taxRes = await client.raw(
    `SELECT
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'purchase_order' THEN ${numericCastExpr(conn.dialect, fp.cols.amount)} ELSE 0 END), 0) AS po_total,
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'purchase_order' THEN ${numericCastExpr(conn.dialect, fp.cols.taxAmount)} ELSE 0 END), 0) AS po_tax,
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'manual' THEN ${numericCastExpr(conn.dialect, fp.cols.amount)} ELSE 0 END), 0) AS manual_total,
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'manual' THEN ${numericCastExpr(conn.dialect, fp.cols.taxAmount)} ELSE 0 END), 0) AS manual_tax,
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'receivable' AND ${fp.cols.sourceType} = 'slag_weighbill' THEN ${numericCastExpr(conn.dialect, fp.cols.taxAmount)} ELSE 0 END), 0) AS disposal_tax,
       COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'slag_weighbill' THEN ${numericCastExpr(conn.dialect, fp.cols.taxAmount)} ELSE 0 END), 0) AS raw_slag_tax
     FROM ${fp.tableSql}
     WHERE ${fp.cols.subjectId} = ?
       AND ${fp.cols.businessDate} >= ?
       AND ${fp.cols.businessDate} <= ?
       AND ${fp.cols.status} <> 'void'
       AND ${fp.cols.sourceType} IN ('purchase_order', 'manual', 'slag_weighbill')`,
    [subjectId, dateFrom, dateTo],
  );
  const nonSlagRow = extractSqlRows(taxRes)[0] ?? {};
  const poPayableCents = toCents(nonSlagRow.po_total);
  const poInputVatCents = toCents(nonSlagRow.po_tax);
  const manualPayableCents = toCents(nonSlagRow.manual_total);
  const manualInputVatCents = toCents(nonSlagRow.manual_tax);
  const disposalOutputVatCents = toCents(nonSlagRow.disposal_tax);
  const rawSlagInputVatCents = toCents(nonSlagRow.raw_slag_tax);

  const drafts: VoucherDraft[] = [];

  // 1. Slag disposal fee revenue voucher (with output VAT separation when tax > 0)
  const disposalCents = toCents(summary.disposalFeeRevenue);
  if (disposalCents > 0n) {
    const hasOutputVat =
      disposalOutputVatCents > 0n && disposalOutputVatCents < disposalCents;
    const netDisposalCents = hasOutputVat
      ? disposalCents - disposalOutputVatCents
      : disposalCents;
    const lines: DoubleEntryLineDraft[] = [
      {
        accountCode: '1122.01',
        accountName: '应收账款-炉渣处置费',
        summary: `${period} 焚烧电厂原渣处置费应收`,
        debitCents: disposalCents,
        creditCents: 0n,
      },
      {
        accountCode: '6001.01',
        accountName: '主营业务收入-炉渣处置费',
        summary: `${period} 确认原渣处置费收入`,
        debitCents: 0n,
        creditCents: netDisposalCents,
      },
    ];
    if (hasOutputVat) {
      lines.push({
        accountCode: '2221.01.05',
        accountName: '应交税费-应交增值税(销项税额)',
        summary: `${period} 原渣处置费销项税额`,
        debitCents: 0n,
        creditCents: disposalOutputVatCents,
      });
    }
    drafts.push({
      sourceType: 'disposal_fee',
      summary: `${period} 原渣处置费收入结算`,
      lines,
    });
  }

  // 2. Raw slag feedstock purchase voucher (with input VAT separation when tax > 0)
  const rawPurchaseCents = toCents(summary.rawSlagPurchaseCost);
  if (rawPurchaseCents > 0n) {
    const hasInputVat =
      rawSlagInputVatCents > 0n && rawSlagInputVatCents < rawPurchaseCents;
    const netRawPurchaseCents = hasInputVat
      ? rawPurchaseCents - rawSlagInputVatCents
      : rawPurchaseCents;
    const lines: DoubleEntryLineDraft[] = [
      {
        accountCode: '1403.01',
        accountName: '原材料-炉渣原渣',
        summary: `${period} 原渣进厂采购入库`,
        debitCents: netRawPurchaseCents,
        creditCents: 0n,
      },
    ];
    if (hasInputVat) {
      lines.push({
        accountCode: '2221.01.01',
        accountName: '应交税费-应交增值税(进项税额)',
        summary: `${period} 原渣采购进项税额`,
        debitCents: rawSlagInputVatCents,
        creditCents: 0n,
      });
    }
    lines.push({
      accountCode: '2202.01',
      accountName: '应付账款-原渣采购',
      summary: `${period} 应付焚烧厂原渣款`,
      debitCents: 0n,
      creditCents: rawPurchaseCents,
    });
    drafts.push({
      sourceType: 'raw_slag_purchase',
      summary: `${period} 炉渣原渣采购入库`,
      lines,
    });
  }

  // 3a. Procurement payables (inventory raw materials / spares + input VAT)
  if (poPayableCents > 0n) {
    const netCostCents =
      poInputVatCents > 0n && poInputVatCents < poPayableCents
        ? poPayableCents - poInputVatCents
        : poPayableCents;
    const lines: DoubleEntryLineDraft[] = [
      {
        accountCode: '1403.02',
        accountName: '原材料-备件及生产辅料',
        summary: `${period} 采购订单入库应付入账`,
        debitCents: netCostCents,
        creditCents: 0n,
      },
    ];
    if (poInputVatCents > 0n && poInputVatCents < poPayableCents) {
      lines.push({
        accountCode: '2221.01.01',
        accountName: '应交税费-应交增值税(进项税额)',
        summary: `${period} 采购进项税额`,
        debitCents: poInputVatCents,
        creditCents: 0n,
      });
    }
    lines.push({
      accountCode: '2202.02',
      accountName: '应付账款-供应商及费用',
      summary: `${period} 确认供应商采购应付账款`,
      debitCents: 0n,
      creditCents: poPayableCents,
    });
    drafts.push({
      sourceType: 'purchase_payable',
      summary: `${period} 采购应付入账`,
      lines,
    });
  }

  // 3b. Manual operating / outsourcing expense payables (isolated from inventory 1403)
  if (manualPayableCents > 0n) {
    const netExpenseCents =
      manualInputVatCents > 0n && manualInputVatCents < manualPayableCents
        ? manualPayableCents - manualInputVatCents
        : manualPayableCents;
    const lines: DoubleEntryLineDraft[] = [
      {
        accountCode: '6602',
        accountName: '管理费用-日常及外协费用',
        summary: `${period} 费用及外协服务应付入账`,
        debitCents: netExpenseCents,
        creditCents: 0n,
      },
    ];
    if (manualInputVatCents > 0n && manualInputVatCents < manualPayableCents) {
      lines.push({
        accountCode: '2221.01.01',
        accountName: '应交税费-应交增值税(进项税额)',
        summary: `${period} 费用进项税额`,
        debitCents: manualInputVatCents,
        creditCents: 0n,
      });
    }
    lines.push({
      accountCode: '2202.02',
      accountName: '应付账款-供应商及费用',
      summary: `${period} 确认费用应付账款`,
      debitCents: 0n,
      creditCents: manualPayableCents,
    });
    drafts.push({
      sourceType: 'manual_expense_payable',
      summary: `${period} 日常及外协费用应付入账`,
      lines,
    });
  }

  // 4. Sales shipment receivables voucher
  const salesRecvCents = toCents(summary.salesReceivableTotal);
  if (salesRecvCents > 0n) {
    drafts.push({
      sourceType: 'sales_receivable',
      summary: `${period} 炉渣分选产品销售收入`,
      lines: [
        {
          accountCode: '1122.02',
          accountName: '应收账款-资源化产品',
          summary: `${period} 金属/尾砂发货应收`,
          debitCents: salesRecvCents,
          creditCents: 0n,
        },
        {
          accountCode: '6001.02',
          accountName: '主营业务收入-资源化产品销售',
          summary: `${period} 确认分选产品销售收入`,
          debitCents: 0n,
          creditCents: salesRecvCents,
        },
      ],
    });
  }

  // 5. Sales collection voucher
  const salesPaidCents = toCents(summary.salesReceivablePaid);
  if (salesPaidCents > 0n) {
    drafts.push({
      sourceType: 'sales_collection',
      summary: `${period} 销售回款入账`,
      lines: [
        {
          accountCode: '1002',
          accountName: '银行存款',
          summary: `${period} 收到客户销售货款`,
          debitCents: salesPaidCents,
          creditCents: 0n,
        },
        {
          accountCode: '1122.02',
          accountName: '应收账款-资源化产品',
          summary: `${period} 冲减客户应收账款`,
          debitCents: 0n,
          creditCents: salesPaidCents,
        },
      ],
    });
  }

  // Keep ordinary issues out of shipment COGS and credit the same materials
  // account used at receipt. Other stock movements retain a separate memo.
  const carryover = carryoverDraft(period, costReport.totals);
  if (carryover) drafts.push(carryover);

  // Validate all drafts before opening transaction
  const validatedDrafts = drafts.map((draft) => ({
    draft,
    totals: assertVoucherBalanced(draft),
  }));

  const now = new Date().toISOString();
  const voucherDate = dateTo;
  const voucherPrefix = `PZ-${period.replace('-', '')}-`;

  const createdVouchers = await database.transaction(async (tx) => {
    await lockSlagPeriod(tx, subjectId, period);
    const existingVouchers = (await tx.repository('finVouchers').findMany({
      filter: { subjectId, period },
      limit: 500,
    })) as unknown as Row[];
    const existingBySource = new Map(
      existingVouchers.map((v) => [text(v.sourceType), v]),
    );

    // A void or full return can reduce a source to zero. In that case it is
    // absent from validatedDrafts but its old automatically generated draft
    // must still disappear. Manual and imported entries are not ours to rebuild.
    const regeneratingSources = new Set([
      'disposal_fee',
      'raw_slag_purchase',
      'purchase_payable',
      'manual_expense_payable',
      'sales_receivable',
      'sales_collection',
      'cost_carryover',
    ]);
    // Delete all regeneratable draft vouchers first so voucher numbers never collide
    const survivingVouchers: Row[] = [];
    for (const v of existingVouchers) {
      if (
        text(v.status) === 'draft' &&
        text(v.voucherNo).startsWith(voucherPrefix) &&
        regeneratingSources.has(text(v.sourceType))
      ) {
        const oldId = text(v.id);
        const claim = await tx.repository('finVouchers').updateOne({
          filter: { id: oldId, status: 'draft' },
          values: { updatedAt: now },
        });
        if (!claim.record) {
          throw new ApiError({
            status: 'ABORTED',
            domain: 'finance',
            reason: 'VOUCHER_CHANGED',
            message: '凭证状态已变化，请刷新后重试。',
          });
        }
        await tx
          .repository('finVoucherLines')
          .deleteMany({ filter: { voucherId: oldId } });
        await tx
          .repository('finVouchers')
          .deleteMany({ filter: { id: oldId } });
      } else {
        survivingVouchers.push(v);
      }
    }

    let maxSeq = 0;
    for (const v of survivingVouchers) {
      const no = text(v.voucherNo);
      if (no.startsWith(voucherPrefix)) {
        const parsed = Number.parseInt(no.slice(voucherPrefix.length), 10);
        if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
      }
    }
    let seq = maxSeq + 1;

    const created: Row[] = [];
    for (const {
      draft,
      totals: { totalDebitCents, totalCreditCents },
    } of validatedDrafts) {
      const existing = existingBySource.get(draft.sourceType);
      if (existing && text(existing.status) !== 'draft') {
        // Never overwrite posted or exported vouchers
        continue;
      }

      const voucherId = randomUUID();
      const voucherNo = `${voucherPrefix}${String(seq++).padStart(4, '0')}`;
      await tx.repository('finVouchers').createOne({
        values: {
          id: voucherId,
          subjectId,
          period,
          voucherNo,
          voucherDate,
          voucherWord: '记',
          sourceType: draft.sourceType,
          summary: draft.summary,
          totalDebit: formatMoney(totalDebitCents),
          totalCredit: formatMoney(totalCreditCents),
          status: 'draft',
          exportedFormat: null,
          exportedAt: null,
          createdBy: actorId,
          createdAt: now,
          updatedAt: now,
        } as never,
      });

      for (let i = 0; i < draft.lines.length; i++) {
        const line = draft.lines[i];
        await tx.repository('finVoucherLines').createOne({
          values: {
            id: randomUUID(),
            voucherId,
            lineNo: i + 1,
            accountCode: line.accountCode,
            accountName: line.accountName,
            auxCounterparty: line.auxCounterparty ?? null,
            summary: line.summary,
            debitAmount: formatMoney(line.debitCents),
            creditAmount: formatMoney(line.creditCents),
            createdAt: now,
          } as never,
        });
      }

      const saved = (await tx
        .repository('finVouchers')
        .findOne({ filter: { id: voucherId } })) as Row;
      created.push(saved);
    }

    return created;
  });

  if (createdVouchers.length > 0) {
    await recordFinanceAudit(database, {
      subjectId,
      entityType: 'period',
      entityId: randomUUID(),
      entityNo: period,
      action: 'create',
      actorId,
      reason: `自动生成 ${period} 会计凭证 ${createdVouchers.length} 张`,
      after: { period, count: createdVouchers.length },
    });
  }

  return { period, generated: createdVouchers.length, items: createdVouchers };
}

function csvCell(v: unknown): string {
  const s = text(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * Formats double-entry vouchers into Kingdee Cloud Galaxy (`kingdee`) or
 * Yonyou U8/NC (`yonyou`) standard UTF-8 BOM CSV import templates.
 */
export function formatVouchersForExternalErp(
  format: 'kingdee' | 'yonyou',
  companyCode: string,
  vouchers: readonly (Row & { lines: Row[] })[],
): string {
  const headers =
    format === 'kingdee'
      ? [
          '账簿编码',
          '凭证日期',
          '凭证字',
          '凭证号',
          '分录行号',
          '摘要',
          '科目编码',
          '科目名称',
          '核算维度-往来单位',
          '币别',
          '原币借方',
          '原币贷方',
        ]
      : [
          '账套号',
          '制单日期',
          '凭证类别',
          '凭证编号',
          '行号',
          '摘要',
          '科目编码',
          '科目名称',
          '辅助核算-客户供应商',
          '币种',
          '借方金额',
          '贷方金额',
        ];

  const rows: string[] = [headers.map(csvCell).join(',')];
  for (const v of vouchers) {
    for (const line of v.lines) {
      rows.push(
        [
          companyCode,
          text(v.voucherDate),
          text(v.voucherWord) || '记',
          text(v.voucherNo),
          text(line.lineNo),
          text(line.summary) || text(v.summary),
          text(line.accountCode),
          text(line.accountName),
          text(line.auxCounterparty),
          'CNY',
          text(line.debitAmount) || '0.00',
          text(line.creditAmount) || '0.00',
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return `\ufeff${rows.join('\r\n')}\r\n`;
}
