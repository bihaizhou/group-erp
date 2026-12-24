import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import {
  divideMoneyByTonsToCents,
  maxMoney,
  maxTons,
  moneyNumber,
  toCents,
  toMilliTons,
  tonsNumber,
} from './decimal.js';

type Row = Record<string, unknown>;

const EFFECTIVE_ORDER_STATUSES = [
  'approved',
  'inExecution',
  'partiallyFulfilled',
  'fulfilled',
  'completed',
  'closed',
] as const;

export interface RawClient {
  raw(sql: string, bindings?: readonly unknown[]): Promise<unknown>;
}

export function extractRows(result: unknown): Row[] {
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const maybeRows = (result as { rows?: unknown }).rows;
    if (Array.isArray(maybeRows)) return maybeRows as Row[];
  }
  return [];
}

function resolveSqlIdent(
  c: DatabaseConnection,
  table: string,
  field: string,
): { tableSql: string; colSql: string } {
  const compiled = c.query.selectFrom(table).select(field).compile();
  const match = /^select (.+?) as ["`][^"`]+["`] from (.+)$/iu.exec(
    compiled.sql,
  );
  if (!match) {
    throw new Error(`Cannot resolve SQL identifier for ${table}.${field}`);
  }
  return { colSql: match[1], tableSql: match[2] };
}

export function resolveTable(
  c: DatabaseConnection,
  table: string,
  fields: string[],
) {
  let tableSql = '';
  const cols: Record<string, string> = {};
  for (const field of fields) {
    const resolved = resolveSqlIdent(c, table, field);
    tableSql = resolved.tableSql;
    cols[field] = resolved.colSql;
  }
  return { tableSql, cols };
}

export function numExpr(dialect: string, colSql: string): string {
  const safeVal = `COALESCE(NULLIF(TRIM(CAST(${colSql} AS TEXT)), ''), '0')`;
  if (dialect === 'postgres') {
    return `CAST(${safeVal} AS NUMERIC(18,4))`;
  }
  return `CAST(${safeVal} AS REAL)`;
}

export interface FinanceSummaryFilter {
  subjectId?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

export interface FinanceSummaryResult {
  intakeNetTons: number;
  intakeDryTons: number;
  processedTons: number;
  disposalFeeRevenue: number;
  rawSlagPurchaseCost: number;
  salesOrderAmount: number;
  salesReceivableTotal: number;
  salesReceivablePaid: number;
  salesReceivableOutstanding: number;
  purchaseOrderAmount: number;
  payableTotal: number;
  payablePaid: number;
  payableOutstanding: number;
  receivableTotal: number;
  receivablePaid: number;
  receivableOutstanding: number;
  totalRevenue: number;
  totalCost: number;
  unitRevenue: number;
  unitCost: number;
  unitMargin: number;
  estimateBaseTons: number;
  poCount: number;
  soCount: number;
  weighbillCount: number;
}

/**
 * Computes full-dataset Finance & Slag Unit-Ton summary directly via SQL
 * SUM/COUNT/CASE aggregation (O(1) Node memory, zero 500/5000-row silent
 * truncation) and exact BigInt fixed-point arithmetic for derived ratios.
 */
export async function computeFinanceSummarySql(
  database: DatabaseManager,
  filter: FinanceSummaryFilter,
): Promise<FinanceSummaryResult> {
  const [result] = await financeSummaries(database, filter);
  return result;
}

/** Same recognition rules as the finance page, grouped in SQL for the dashboard. */
export async function projectFinanceSummaries(
  database: DatabaseManager,
  ids: string[],
  dateFrom: string,
  dateTo: string,
) {
  if (!ids.length) return [];
  return financeSummaries(database, { dateFrom, dateTo }, ids);
}

async function financeSummaries(
  database: DatabaseManager,
  filter: FinanceSummaryFilter,
  ids?: string[],
): Promise<FinanceSummaryResult[]> {
  const conn = database.connection();
  const dialect = conn.dialect;
  const client = await conn.client<RawClient>();
  const subjectId = filter.subjectId || null;
  const dateFrom = filter.dateFrom || null;
  const dateTo = filter.dateTo || null;

  const buildWhere = (
    subjectCol: string,
    dateCol?: string,
    extraClauses: string[] = [],
  ) => {
    const clauses: string[] = [...extraClauses];
    const bindings: unknown[] = [];
    if (ids) {
      clauses.push(`${subjectCol} IN (${ids.map(() => '?').join(', ')})`);
      bindings.push(...ids);
    } else if (subjectId) {
      clauses.push(`${subjectCol} = ?`);
      bindings.push(subjectId);
    }
    if (dateCol && dateFrom) {
      clauses.push(`${dateCol} >= ?`);
      bindings.push(dateFrom);
    }
    if (dateCol && dateTo) {
      clauses.push(`${dateCol} <= ?`);
      bindings.push(dateTo);
    }
    return {
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
      bindings,
    };
  };

  // 1. Weighbills SQL aggregation
  const wb = resolveTable(conn, 'prdSlagWeighbills', [
    'subjectId',
    'businessDate',
    'status',
    'netTons',
    'dryTons',
    'settlementMode',
    'amount',
  ]);
  const wbWhere = buildWhere(wb.cols.subjectId, wb.cols.businessDate, [
    `${wb.cols.status} <> 'void'`,
  ]);
  const wbSql = `
    SELECT
      COUNT(*) AS cnt,
      COALESCE(SUM(${numExpr(dialect, wb.cols.netTons)}), 0) AS net_tons,
      COALESCE(SUM(${numExpr(dialect, wb.cols.dryTons)}), 0) AS dry_tons,
      COALESCE(SUM(CASE WHEN ${wb.cols.settlementMode} = 'disposal_fee' THEN ${numExpr(dialect, wb.cols.amount)} ELSE 0 END), 0) AS disposal_rev,
      COALESCE(SUM(CASE WHEN ${wb.cols.settlementMode} = 'purchase_cost' THEN ${numExpr(dialect, wb.cols.amount)} ELSE 0 END), 0) AS purchase_cost
    FROM ${wb.tableSql}
    ${wbWhere.whereSql}
  `;

  // 2. Confirmed shift reports feedstock SQL aggregation
  const sr = resolveTable(conn, 'prdShiftReports', [
    'id',
    'subjectId',
    'reportDate',
    'status',
  ]);
  const srm = resolveTable(conn, 'prdShiftReportMaterials', [
    'reportId',
    'role',
    'quantity',
  ]);
  const srWhere = buildWhere(
    `r.${sr.cols.subjectId}`,
    `r.${sr.cols.reportDate}`,
    [`r.${sr.cols.status} = 'confirmed'`, `m.${srm.cols.role} = 'feedstock'`],
  );
  const srSql = `
    SELECT
      COALESCE(SUM(${numExpr(dialect, `m.${srm.cols.quantity}`)}), 0) AS processed_tons
    FROM ${srm.tableSql} m
    INNER JOIN ${sr.tableSql} r ON m.${srm.cols.reportId} = r.${sr.cols.id}
    ${srWhere.whereSql}
  `;

  // 3. Finance payables & receivables SQL aggregation
  const fp = resolveTable(conn, 'finPayables', [
    'id',
    'subjectId',
    'businessDate',
    'status',
    'direction',
    'sourceType',
    'amount',
    'paidAmount',
  ]);
  const fpWhere = buildWhere(fp.cols.subjectId, fp.cols.businessDate, [
    `${fp.cols.status} <> 'void'`,
  ]);
  // AP is a current balance against the original payable. A refund without
  // a target never reduces another supplier's open amount or creates revenue.
  const credits = resolveTable(conn, 'finPurchaseReturns', [
    'subjectId',
    'targetId',
    'amount',
    'businessDate',
  ]);
  const creditSql = `(SELECT COALESCE(SUM(${numExpr(dialect, 'cr.' + credits.cols.amount)}),0)
    FROM ${credits.tableSql} cr
    WHERE cr.${credits.cols.targetId} = ap.${fp.cols.id} AND cr.${credits.cols.subjectId} = ap.${fp.cols.subjectId})`;
  const fpSql = `
    SELECT
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' THEN ${numExpr(dialect, fp.cols.amount)} - ${creditSql} ELSE 0 END), 0) AS pay_total,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' THEN ${numExpr(dialect, fp.cols.paidAmount)} ELSE 0 END), 0) AS pay_paid,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'receivable' THEN ${numExpr(dialect, fp.cols.amount)} ELSE 0 END), 0) AS rec_total,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'receivable' THEN ${numExpr(dialect, fp.cols.paidAmount)} ELSE 0 END), 0) AS rec_paid,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'manual' THEN ${numExpr(dialect, fp.cols.amount)} ELSE 0 END), 0) AS manual_pay,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'payable' AND ${fp.cols.sourceType} = 'purchase_order' THEN ${numExpr(dialect, fp.cols.amount)} ELSE 0 END), 0) AS po_pay,
      COALESCE(SUM(CASE WHEN ${fp.cols.direction} = 'receivable' AND ${fp.cols.sourceType} = 'manual' THEN ${numExpr(dialect, fp.cols.amount)} ELSE 0 END), 0) AS manual_rec
    FROM ${fp.tableSql} ap
    ${fpWhere.whereSql}
  `;
  const returnWhere = buildWhere(
    credits.cols.subjectId,
    credits.cols.businessDate,
  );
  const returnSql = `SELECT COALESCE(SUM(${numExpr(dialect, credits.cols.amount)}),0) AS handled
    FROM ${credits.tableSql} ${returnWhere.whereSql}`;

  // 4. Sales receivables (by shipment date) & sales payments (by actual payment date paidAt)
  const recv = resolveTable(conn, 'salesReceivables', [
    'id',
    'subjectId',
    'documentId',
    'status',
    'amount',
  ]);
  const sdoc = resolveTable(conn, 'stockDocuments', ['id', 'occurredOn']);
  const sp = resolveTable(conn, 'salesPayments', [
    'receivableId',
    'amount',
    'paidAt',
  ]);
  const recvWhere = buildWhere(
    `r.${recv.cols.subjectId}`,
    `d.${sdoc.cols.occurredOn}`,
    [`r.${recv.cols.status} <> 'void'`],
  );
  const recvSql = `
    SELECT
      COALESCE(SUM(${numExpr(dialect, `r.${recv.cols.amount}`)}), 0) AS recv_total
    FROM ${recv.tableSql} r
    LEFT JOIN ${sdoc.tableSql} d ON r.${recv.cols.documentId} = d.${sdoc.cols.id}
    ${recvWhere.whereSql}
  `;
  const spWhere = buildWhere(
    `r.${recv.cols.subjectId}`,
    `p.${sp.cols.paidAt}`,
    [`r.${recv.cols.status} <> 'void'`],
  );
  const spSql = `
    SELECT
      COALESCE(SUM(${numExpr(dialect, `p.${sp.cols.amount}`)}), 0) AS paid_total
    FROM ${sp.tableSql} p
    INNER JOIN ${recv.tableSql} r ON p.${sp.cols.receivableId} = r.${recv.cols.id}
    ${spWhere.whereSql}
  `;

  // 5. Effective Sales Orders & Purchase Orders SQL aggregation
  const so = resolveTable(conn, 'salesOrders', [
    'subjectId',
    'occurredOn',
    'status',
    'totalAmount',
  ]);
  const po = resolveTable(conn, 'purchaseOrders', [
    'subjectId',
    'occurredOn',
    'status',
    'totalAmount',
  ]);
  const statusPlaceholders = EFFECTIVE_ORDER_STATUSES.map(() => '?').join(', ');
  const soWhere = buildWhere(so.cols.subjectId, so.cols.occurredOn, [
    `${so.cols.status} IN (${statusPlaceholders})`,
  ]);
  const soBindings = [...EFFECTIVE_ORDER_STATUSES, ...soWhere.bindings];
  const soSql = `
    SELECT
      COUNT(*) AS cnt,
      COALESCE(SUM(${numExpr(dialect, so.cols.totalAmount)}), 0) AS total_amount
    FROM ${so.tableSql}
    ${soWhere.whereSql}
  `;

  const poWhere = buildWhere(po.cols.subjectId, po.cols.occurredOn, [
    `${po.cols.status} IN (${statusPlaceholders})`,
  ]);
  const poBindings = [...EFFECTIVE_ORDER_STATUSES, ...poWhere.bindings];
  const poSql = `
    SELECT
      COUNT(*) AS cnt,
      COALESCE(SUM(${numExpr(dialect, po.cols.totalAmount)}), 0) AS total_amount
    FROM ${po.tableSql}
    ${poWhere.whereSql}
  `;

  const read = async (sql: string, bindings: unknown[], column: string) => {
    const grouped = ids
      ? sql.replace('SELECT', `SELECT ${column} AS project_id,`) +
        ` GROUP BY ${column}`
      : sql;
    const rows = extractRows(await client.raw(grouped, bindings));
    return new Map(
      rows.map((row) => [
        typeof row.project_id === 'string' ? row.project_id : '',
        row,
      ]),
    );
  };
  const results = await Promise.all([
    read(wbSql, wbWhere.bindings, wb.cols.subjectId),
    read(srSql, srWhere.bindings, 'r.' + sr.cols.subjectId),
    read(fpSql, fpWhere.bindings, 'ap.' + fp.cols.subjectId),
    read(recvSql, recvWhere.bindings, 'r.' + recv.cols.subjectId),
    read(spSql, spWhere.bindings, 'r.' + recv.cols.subjectId),
    read(soSql, soBindings, so.cols.subjectId),
    read(poSql, poBindings, po.cols.subjectId),
    read(returnSql, returnWhere.bindings, credits.cols.subjectId),
  ]);
  return (ids ?? ['']).map((id) =>
    calculateSummary(results.map((rows) => rows.get(id) ?? {})),
  );
}

function calculateSummary(rows: Row[]): FinanceSummaryResult {
  const [wbRow, srRow, fpRow, recvRow, spRow, soRow, poRow, returned] = rows;
  // All downstream financial arithmetic uses exact fixed-point BigInt math
  const intakeNetTons = toMilliTons(wbRow.net_tons);
  const intakeDryTons = toMilliTons(wbRow.dry_tons);
  const processedTons = toMilliTons(srRow.processed_tons);

  const disposalFeeRevenue = toCents(wbRow.disposal_rev);
  const rawSlagPurchaseCost = toCents(wbRow.purchase_cost);
  const salesOrderAmount = toCents(soRow.total_amount);
  const purchaseOrderAmount = toCents(poRow.total_amount);

  const payableTotal = toCents(fpRow.pay_total);
  const payablePaid = toCents(fpRow.pay_paid);
  const payableOutstanding = payableTotal - payablePaid;

  const receivableTotal = toCents(fpRow.rec_total);
  const receivablePaid = toCents(fpRow.rec_paid);
  const receivableOutstanding = receivableTotal - receivablePaid;

  const salesReceivableTotal = toCents(recvRow.recv_total);
  const salesReceivablePaid = toCents(spRow.paid_total);
  const salesReceivableOutstanding = maxMoney(
    0n,
    salesReceivableTotal - salesReceivablePaid,
  );

  const manualPayableAmount = toCents(fpRow.manual_pay);
  const poPayableAmount = toCents(fpRow.po_pay) - toCents(returned?.handled);
  const manualReceivableAmount = toCents(fpRow.manual_rec);

  const baseTons = maxTons(processedTons, intakeNetTons);
  const recognizedSales = salesReceivableTotal;
  const totalRevenue =
    disposalFeeRevenue + recognizedSales + manualReceivableAmount;
  const totalCost = rawSlagPurchaseCost + manualPayableAmount + poPayableAmount;

  const unitRevenue = divideMoneyByTonsToCents(totalRevenue, baseTons);
  const unitCost = divideMoneyByTonsToCents(totalCost, baseTons);
  const unitMargin = divideMoneyByTonsToCents(
    totalRevenue - totalCost,
    baseTons,
  );

  return {
    intakeNetTons: tonsNumber(intakeNetTons),
    intakeDryTons: tonsNumber(intakeDryTons),
    processedTons: tonsNumber(processedTons),
    disposalFeeRevenue: moneyNumber(disposalFeeRevenue),
    rawSlagPurchaseCost: moneyNumber(rawSlagPurchaseCost),
    salesOrderAmount: moneyNumber(salesOrderAmount),
    salesReceivableTotal: moneyNumber(salesReceivableTotal),
    salesReceivablePaid: moneyNumber(salesReceivablePaid),
    salesReceivableOutstanding: moneyNumber(salesReceivableOutstanding),
    purchaseOrderAmount: moneyNumber(purchaseOrderAmount),
    payableTotal: moneyNumber(payableTotal),
    payablePaid: moneyNumber(payablePaid),
    payableOutstanding: moneyNumber(payableOutstanding),
    receivableTotal: moneyNumber(receivableTotal),
    receivablePaid: moneyNumber(receivablePaid),
    receivableOutstanding: moneyNumber(receivableOutstanding),
    totalRevenue: moneyNumber(totalRevenue),
    totalCost: moneyNumber(totalCost),
    unitRevenue: moneyNumber(unitRevenue),
    unitCost: moneyNumber(unitCost),
    unitMargin: moneyNumber(unitMargin),
    estimateBaseTons: tonsNumber(baseTons),
    poCount: Number(poRow.cnt ?? 0),
    soCount: Number(soRow.cnt ?? 0),
    weighbillCount: Number(wbRow.cnt ?? 0),
  };
}

/**
 * Streams through an entire repository in pages so batch sync operations
 * never silently truncate at an arbitrary `limit`.
 */
export async function findAllChunked(
  database: DatabaseManager,
  collection: string,
  filter?: Record<string, unknown>,
  chunkSize = 500,
): Promise<Row[]> {
  const results: Row[] = [];
  let offset = 0;
  for (;;) {
    const batch = (await database.repository(collection).findMany({
      ...(filter && Object.keys(filter).length > 0
        ? { filter: filter as never }
        : {}),
      sort: (s) => [s.field('id').asc()],
      limit: chunkSize,
      offset,
    })) as unknown as Row[];
    results.push(...batch);
    if (batch.length < chunkSize) break;
    offset += batch.length;
  }
  return results;
}
