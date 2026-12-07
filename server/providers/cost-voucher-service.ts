import type { DatabaseManager } from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';
import { randomUUID } from 'node:crypto';
import {
  divideMoneyByTonsToCents,
  formatMoney,
  formatTons,
  moneyNumber,
  multiplyQtyPriceToCents,
  toCents,
  toMilliTons,
  tonsNumber,
} from './decimal.js';
import { computeFinanceSummarySql } from './finance-analytics.js';
import { recordFinanceAudit } from './finance-governance.js';
import {
  extractSqlRows,
  findAllChunked,
  numericCastExpr,
  resolveSqlTable,
  type RawSqlClient,
} from './sql-helpers.js';

type Row = Record<string, unknown>;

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
  inboundQty: number;
  inboundCost: number;
  outboundQty: number;
  outboundCost: number;
  endingQty: number;
  endingAvgUnitCost: number;
  endingValue: number;
}

export interface MovingAverageCostReport {
  subjectId: string;
  period: string | null;
  items: MovingAverageSkuCost[];
  totals: {
    inboundCost: number;
    wipTransferCost?: number;
    outboundCost: number;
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
  'salesReturn',
  'issueReturn',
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
  const endDate = period ? `${period}-31` : null;

  const [docs, docLines, poLines, soLines, priceLists, weighbills, skus] =
    await Promise.all([
      findAllChunked(
        database,
        'stockDocuments',
        { subjectId, status: 'posted' },
        500,
      ),
      findAllChunked(database, 'stockDocumentLines', undefined, 500),
      findAllChunked(database, 'purchaseOrderLines', undefined, 500),
      findAllChunked(database, 'salesOrderLines', undefined, 500),
      findAllChunked(
        database,
        'salesCustomerPriceLists',
        { subjectId },
        500,
      ).catch(() => [] as Row[]),
      findAllChunked(database, 'prdSlagWeighbills', { subjectId }, 500),
      findAllChunked(database, 'materialSkus', undefined, 500),
    ]);

  const skuMap = new Map(
    skus.map((s) => [
      text(s.id),
      { code: text(s.code), name: text(s.name) },
    ]),
  );

  // Build cost-price lookup from PO lines and purchase-mode weighbills
  const poLinePrice = new Map<string, string>();
  const skuLatestCostPrice = new Map<string, string>();
  for (const pl of poLines) {
    const up = text(pl.unitPrice);
    if (up && toCents(up) > 0n) {
      poLinePrice.set(text(pl.id), up);
      if (text(pl.skuId)) skuLatestCostPrice.set(text(pl.skuId), up);
    }
  }
  const wbByDocId = new Map<string, Row>();
  for (const wb of weighbills) {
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

  // Build market reference price lookup for finished-goods joint-cost allocation
  const skuMarketRefPrice = new Map<string, string>();
  for (const pl of priceLists) {
    if (text(pl.status) === 'inactive') continue;
    const up = text(pl.unitPrice);
    if (text(pl.skuId) && up && toCents(up) > 0n) {
      skuMarketRefPrice.set(text(pl.skuId), up);
    }
  }
  for (const sl of soLines) {
    const up = text(sl.unitPrice);
    if (text(sl.skuId) && up && toCents(up) > 0n) {
      skuMarketRefPrice.set(text(sl.skuId), up);
    }
  }

  const docById = new Map<string, Row>();
  for (const d of docs) {
    const occ = text(d.occurredOn);
    if (endDate && occ > endDate) continue;
    docById.set(text(d.id), d);
  }

  type StagedLine = {
    skuId: string;
    occurredOn: string;
    stage: 'ext_in' | 'prod_out' | 'prod_in' | 'ext_out';
    quantityMilli: bigint;
    explicitCostCents?: bigint;
  };

  const byDate = new Map<string, StagedLine[]>();
  for (const line of docLines) {
    const doc = docById.get(text(line.documentId));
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
    const qtyMilli = toMilliTons(line.quantity);
    if (!skuId || qtyMilli <= 0n) continue;
    const occurredOn = text(doc.occurredOn);
    const dir = text(doc.direction);

    let stage: StagedLine['stage'] | null = null;
    let explicitCostCents: bigint | undefined;

    if (kind === 'productionIssue') {
      stage = 'prod_out';
    } else if (kind === 'productionReceipt') {
      const wb = wbByDocId.get(text(doc.id));
      if (wb) {
        // Weighbill raw-slag receipt is external raw-material intake, not workshop output
        stage = 'ext_in';
        explicitCostCents =
          text(wb.settlementMode) === 'purchase_cost' ? toCents(wb.amount) : 0n;
      } else {
        stage = 'prod_in';
        const explicitPrice = text(line.unitPrice);
        if (explicitPrice && toCents(explicitPrice) > 0n) {
          explicitCostCents = multiplyQtyPriceToCents(
            formatTons(qtyMilli),
            explicitPrice,
          );
        }
      }
    } else if (
      EXTERNAL_INBOUND_KINDS.has(kind) ||
      ((kind === 'countAdjustment' || kind === 'reversal') && dir === 'inbound')
    ) {
      stage = 'ext_in';
      const unitPrice =
        text(line.unitPrice) ||
        poLinePrice.get(text(line.purchaseOrderLineId)) ||
        skuLatestCostPrice.get(skuId) ||
        '0';
      explicitCostCents = multiplyQtyPriceToCents(
        formatTons(qtyMilli),
        unitPrice,
      );
    } else if (
      EXTERNAL_OUTBOUND_KINDS.has(kind) ||
      ((kind === 'countAdjustment' ||
        kind === 'reversal' ||
        kind === 'transferDiscrepancy') &&
        dir === 'outbound')
    ) {
      stage = 'ext_out';
    }

    if (!stage) continue;
    const bucket = byDate.get(occurredOn) ?? [];
    bucket.push({
      skuId,
      occurredOn,
      stage,
      quantityMilli: qtyMilli,
      explicitCostCents,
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

  const applyOut = (skuId: string, qtyMilli: bigint): bigint => {
    const cur = ensureSku(skuId);
    const unitCostCents = cur.endingAvgUnitCostCents;
    const outCostCents =
      cur.endingQtyMilli > 0n && qtyMilli >= cur.endingQtyMilli
        ? cur.endingValueCents
        : multiplyQtyPriceToCents(
            formatTons(qtyMilli),
            formatMoney(unitCostCents),
          );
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
  let unabsorbedWipPoolCents = 0n;

  const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b));
  for (const date of sortedDates) {
    const entries = byDate.get(date)!;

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
      const needAlloc = prodIns.filter((e) => e.explicitCostCents === undefined);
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

        // Weight by relative market value (`qty * marketPrice`), falling back to tonnage
        const weights = needAlloc.map((e) => {
          const refPrice = skuMarketRefPrice.get(e.skuId);
          if (refPrice && toCents(refPrice) > 0n) {
            const val = multiplyQtyPriceToCents(
              formatTons(e.quantityMilli),
              refPrice,
            );
            if (val > 0n) return val;
          }
          return e.quantityMilli;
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
      externalOutboundTotal += applyOut(e.skuId, e.quantityMilli);
    }
  }

  // Any remaining unabsorbed WIP consumption without finished-goods receipt is expensed in period COGS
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
      inboundQty: tonsNumber(s.inboundQtyMilli),
      inboundCost: moneyNumber(s.inboundCostCents),
      outboundQty: tonsNumber(s.outboundQtyMilli),
      outboundCost: moneyNumber(s.outboundCostCents),
      endingQty: tonsNumber(s.endingQtyMilli),
      endingAvgUnitCost: moneyNumber(s.endingAvgUnitCostCents),
      endingValue: moneyNumber(s.endingValueCents),
    });
  }

  items.sort((a, b) => b.endingValue - a.endingValue || b.inboundQty - a.inboundQty);

  return {
    subjectId,
    period: period ?? null,
    items,
    totals: {
      inboundCost: moneyNumber(externalInboundTotal),
      wipTransferCost: moneyNumber(wipTransferTotal),
      outboundCost: moneyNumber(externalOutboundTotal),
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
  const dateTo = `${period}-31`;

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
       COALESCE(SUM(${numericCastExpr(conn.dialect, fp.cols.amount)}), 0) AS pay_total,
       COALESCE(SUM(${numericCastExpr(conn.dialect, fp.cols.taxAmount)}), 0) AS tax_total
     FROM ${fp.tableSql}
     WHERE ${fp.cols.subjectId} = ?
       AND ${fp.cols.businessDate} >= ?
       AND ${fp.cols.businessDate} <= ?
       AND ${fp.cols.status} <> 'void'
       AND ${fp.cols.direction} = 'payable'
       AND ${fp.cols.sourceType} IN ('purchase_order', 'manual')`,
    [subjectId, dateFrom, dateTo],
  );
  const nonSlagRow = extractSqlRows(taxRes)[0] ?? {};
  const nonSlagPayableCents = toCents(nonSlagRow.pay_total);
  const inputVatCents = toCents(nonSlagRow.tax_total);

  const drafts: VoucherDraft[] = [];

  // 1. Slag disposal fee revenue voucher
  const disposalCents = toCents(summary.disposalFeeRevenue);
  if (disposalCents > 0n) {
    drafts.push({
      sourceType: 'disposal_fee',
      summary: `${period} 原渣处置费收入结算`,
      lines: [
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
          creditCents: disposalCents,
        },
      ],
    });
  }

  // 2. Raw slag feedstock purchase voucher
  const rawPurchaseCents = toCents(summary.rawSlagPurchaseCost);
  if (rawPurchaseCents > 0n) {
    drafts.push({
      sourceType: 'raw_slag_purchase',
      summary: `${period} 炉渣原渣采购入库`,
      lines: [
        {
          accountCode: '1403.01',
          accountName: '原材料-炉渣原渣',
          summary: `${period} 原渣进厂采购入库`,
          debitCents: rawPurchaseCents,
          creditCents: 0n,
        },
        {
          accountCode: '2202.01',
          accountName: '应付账款-原渣采购',
          summary: `${period} 应付焚烧厂原渣款`,
          debitCents: 0n,
          creditCents: rawPurchaseCents,
        },
      ],
    });
  }

  // 3. Procurement & expense payables (with VAT split, strictly isolated from raw-slag weighbills)
  const payableCents = nonSlagPayableCents;
  if (payableCents > 0n) {
    const netCostCents =
      inputVatCents > 0n && inputVatCents < payableCents
        ? payableCents - inputVatCents
        : payableCents;
    const lines: DoubleEntryLineDraft[] = [
      {
        accountCode: '1403.02',
        accountName: '原材料-备件及生产辅料',
        summary: `${period} 采购及外协费用入账`,
        debitCents: netCostCents,
        creditCents: 0n,
      },
    ];
    if (inputVatCents > 0n && inputVatCents < payableCents) {
      lines.push({
        accountCode: '2221.01.01',
        accountName: '应交税费-应交增值税(进项税额)',
        summary: `${period} 采购进项税额`,
        debitCents: inputVatCents,
        creditCents: 0n,
      });
    }
    lines.push({
      accountCode: '2202.02',
      accountName: '应付账款-供应商及费用',
      summary: `${period} 确认供应商应付账款`,
      debitCents: 0n,
      creditCents: payableCents,
    });
    drafts.push({
      sourceType: 'purchase_payable',
      summary: `${period} 采购与费用应付入账`,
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

  // 6. Monthly inventory cost carryover (from Moving Weighted Average Cost)
  const carryoverCents = toCents(costReport.totals.outboundCost);
  if (carryoverCents > 0n) {
    drafts.push({
      sourceType: 'cost_carryover',
      summary: `${period} 月末移动加权平均成本结转`,
      lines: [
        {
          accountCode: '6401',
          accountName: '主营业务成本',
          summary: `${period} 结转炉渣分选与发货成本`,
          debitCents: carryoverCents,
          creditCents: 0n,
        },
        {
          accountCode: '1405',
          accountName: '库存商品',
          summary: `${period} 移动加权平均出库成本结转`,
          debitCents: 0n,
          creditCents: carryoverCents,
        },
      ],
    });
  }

  const now = new Date().toISOString();
  const voucherDate = `${period}-28`;
  const existingVouchers = await findAllChunked(
    database,
    'finVouchers',
    { subjectId, period },
    200,
  );
  const existingBySource = new Map(
    existingVouchers.map((v) => [text(v.sourceType), v]),
  );

  const createdVouchers: Row[] = [];
  let seq = existingVouchers.length + 1;

  for (const draft of drafts) {
    const { totalDebitCents, totalCreditCents } = assertVoucherBalanced(draft);
    const existing = existingBySource.get(draft.sourceType);
    if (existing && text(existing.status) !== 'draft') {
      // Never overwrite posted or exported vouchers
      continue;
    }
    if (existing && text(existing.status) === 'draft') {
      const oldId = text(existing.id);
      await database
        .repository('finVoucherLines')
        .deleteMany({ filter: { voucherId: oldId } });
      await database
        .repository('finVouchers')
        .deleteMany({ filter: { id: oldId } });
    }

    const voucherId = randomUUID();
    const voucherNo = `PZ-${period.replace('-', '')}-${String(seq++).padStart(4, '0')}`;
    await database.repository('finVouchers').createOne({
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
      await database.repository('finVoucherLines').createOne({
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

    const saved = (await database
      .repository('finVouchers')
      .findOne({ filter: { id: voucherId } })) as Row;
    createdVouchers.push(saved);
  }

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
