import type { DatabaseManager } from '@nocobase/db';
import type {
  DailyFlow,
  Horizon,
  PerformanceReport,
  ProjectPerformance,
  Work,
} from '../../shared/operations.js';
import {
  extractRows,
  numExpr,
  projectFinanceSummaries,
  resolveTable,
  type RawClient,
} from './finance-analytics.js';

type Project = Pick<ProjectPerformance, 'id' | 'code' | 'name'>;

// Restrict every aggregate to the same active projects as the product board.
// Group by calendar date in SQL so a missing report remains distinct from zero.
export async function operationsPerformance(
  db: DatabaseManager,
  companies: Project[],
  date: string,
  horizon: Horizon,
  access: PerformanceReport['access'],
  includeStock: boolean | ReadonlySet<string> = false,
): Promise<PerformanceReport> {
  const projects: ProjectPerformance[] = companies.map((company) => ({
    ...company,
    days: [],
    shifts: [],
    target: null,
    rateTarget: null,
    slagStock: null,
    ledger: null,
  }));
  const result = { date, horizon, access, projects };
  if (!access.production || !projects.length) return result;
  const ids = companies.map((p) => p.id);
  const stockIds =
    includeStock === true
      ? ids
      : includeStock instanceof Set
        ? ids.filter((id) => includeStock.has(id))
        : [];
  const hasStockAccess = stockIds.length > 0;
  const stockPlaceholders = stockIds.map(() => '?').join(', ');
  const placeholders = ids.map(() => '?').join(', ');
  const month = date.slice(0, 7);
  const from =
    horizon === 'year'
      ? date.slice(0, 4) + '-01-01'
      : horizon === 'day'
        ? date
        : month + '-01';
  const begin = new Date(date);
  begin.setUTCDate(begin.getUTCDate() - 29);
  const start = [
    begin.toISOString().slice(0, 10),
    month + '-01',
    from,
  ].sort()[0];
  const conn = db.connection();
  const client = await conn.client<RawClient>();
  const read = async (sql: string, bindings: unknown[]) =>
    extractRows(await client.raw(sql, bindings));
  const { tableSql: reports, cols: r } = resolveTable(conn, 'prdShiftReports', [
    'subjectId',
    'unitId',
    'shift',
    'reportDate',
    'status',
    'processedQuantity',
    'metalQuantity',
    'sandQuantity',
    'runtimeMinutes',
    'downtimeMinutes',
  ]);
  const { tableSql: weighbills, cols: w } = resolveTable(
    conn,
    'prdSlagWeighbills',
    ['subjectId', 'businessDate', 'status', 'netTons', 'pricingState', 'skuId'],
  );
  const { tableSql: targets, cols: t } = resolveTable(conn, 'opsKpiTargets', [
    'subjectId',
    'metric',
    'period',
    'targetValue',
  ]);
  const unitMaterials = hasStockAccess
    ? resolveTable(conn, 'prdUnitMaterials', [
        'subjectId',
        'skuId',
        'role',
        'status',
      ])
    : null;
  const stockBalances = hasStockAccess
    ? resolveTable(conn, 'stockBalances', ['subjectId', 'skuId', 'quantity'])
    : null;
  const sum = (col: string) => `SUM(${numExpr(conn.dialect, col)})`;
  const work = `COUNT(*) AS reports, ${sum(r.processedQuantity)} AS processed,
    ${sum(r.metalQuantity)} AS metal, ${sum(r.sandQuantity)} AS sand
    ${access.shifts ? `, SUM(${r.runtimeMinutes}) AS runtime, SUM(${r.downtimeMinutes}) AS stopped` : ''}`;
  const [daily, intake, shifts, goals, ledgers, feedSkus, feedBalances] =
    await Promise.all([
      read(
        `SELECT ${r.subjectId} AS project, CAST(${r.reportDate} AS TEXT) AS dt, ${work}
    FROM ${reports} WHERE ${r.subjectId} IN (${placeholders}) AND ${r.status} = 'confirmed'
    AND ${r.reportDate} BETWEEN ? AND ? GROUP BY ${r.subjectId}, ${r.reportDate}`,
        [...ids, start, date],
      ),
      read(
        `SELECT ${w.subjectId} AS project, CAST(${w.businessDate} AS TEXT) AS dt, ${sum(w.netTons)} AS intake,
    SUM(CASE WHEN ${w.pricingState} = 'pending' THEN 1 ELSE 0 END) AS pending
    FROM ${weighbills} WHERE ${w.subjectId} IN (${placeholders}) AND ${w.status} <> 'void'
    AND ${w.businessDate} BETWEEN ? AND ? GROUP BY ${w.subjectId}, ${w.businessDate}`,
        [...ids, start, date],
      ),
      access.shifts
        ? read(
            `SELECT ${r.subjectId} AS project, ${r.unitId} AS line, ${r.shift} AS shift_code, ${r.status} AS state, ${work}
      FROM ${reports} WHERE ${r.subjectId} IN (${placeholders}) AND ${r.reportDate} = ? AND ${r.status} IN ('draft','confirmed')
      GROUP BY ${r.subjectId}, ${r.unitId}, ${r.shift}, ${r.status} ORDER BY ${r.unitId}, ${r.shift}`,
            [...ids, date],
          )
        : [],
      access.targets
        ? read(
            `SELECT ${t.subjectId} AS project, ${t.metric} AS metric, ${t.targetValue} AS goal
      FROM ${targets} WHERE ${t.subjectId} IN (${placeholders}) AND ${t.period} = ?`,
            [...ids, month],
          )
        : [],
      access.ledger ? projectFinanceSummaries(db, ids, from, date) : [],
      hasStockAccess && unitMaterials
        ? read(
            `SELECT ${unitMaterials.cols.subjectId} AS project, ${unitMaterials.cols.skuId} AS sku
      FROM ${unitMaterials.tableSql}
      WHERE ${unitMaterials.cols.subjectId} IN (${stockPlaceholders})
        AND ${unitMaterials.cols.role} = 'feedstock'
        AND ${unitMaterials.cols.status} = 'active'
      UNION
      SELECT ${w.subjectId} AS project, ${w.skuId} AS sku
      FROM ${weighbills}
      WHERE ${w.subjectId} IN (${stockPlaceholders})
        AND ${w.status} <> 'void'
        AND ${w.skuId} IS NOT NULL`,
            [...stockIds, ...stockIds],
          )
        : [],
      hasStockAccess && stockBalances
        ? read(
            `SELECT ${stockBalances.cols.subjectId} AS project, ${stockBalances.cols.skuId} AS sku,
      ${sum(stockBalances.cols.quantity)} AS qty
      FROM ${stockBalances.tableSql}
      WHERE ${stockBalances.cols.subjectId} IN (${stockPlaceholders})
      GROUP BY ${stockBalances.cols.subjectId}, ${stockBalances.cols.skuId}`,
            stockIds,
          )
        : [],
    ]);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const days = new Map<string, DailyFlow>();
  const day = (row: Record<string, unknown>) => {
    const dt = String(row.dt).slice(0, 10),
      key = String(row.project) + '/' + dt;
    let d = days.get(key);
    if (!d) {
      d = { date: dt, intake: null, pending: 0, work: null };
      byId.get(String(row.project))!.days.push(d);
      days.set(key, d);
    }
    return d;
  };
  const totals = (row: Record<string, unknown>): Work => ({
    reports: Number(row.reports),
    processed: Number(row.processed),
    metal: Number(row.metal),
    sand: Number(row.sand),
    runtime: access.shifts ? Number(row.runtime) : null,
    stopped: access.shifts ? Number(row.stopped) : null,
  });
  for (const row of daily) day(row).work = totals(row);
  for (const row of intake)
    Object.assign(day(row), {
      intake: Number(row.intake),
      pending: access.ledger ? Number(row.pending) : 0,
    });
  for (const row of goals) {
    const project = byId.get(String(row.project))!;
    if (row.metric === 'processed') project.target = Number(row.goal);
    if (row.metric === 'metalRate') project.rateTarget = Number(row.goal);
  }
  for (const row of shifts) {
    const lines = byId.get(String(row.project))!.shifts;
    const unitId = String(row.line),
      shift = String(row.shift_code);
    let line = lines.find((l) => l.unitId === unitId && l.shift === shift);
    if (!line) {
      line = {
        unitId,
        shift,
        drafts: 0,
        reports: 0,
        processed: 0,
        metal: 0,
        sand: 0,
        runtime: 0,
        stopped: 0,
      };
      lines.push(line);
    }
    if (row.state === 'draft') line.drafts = Number(row.reports);
    else Object.assign(line, totals(row));
  }
  if (hasStockAccess) {
    const allowedStockSet = new Set(stockIds);
    const strVal = (v: unknown) => (typeof v === 'string' ? v : '');
    const feedByProject = new Map<string, Set<string>>();
    for (const row of feedSkus) {
      const pid = strVal(row.project);
      const sku = strVal(row.sku);
      if (!pid || !sku) continue;
      const set = feedByProject.get(pid) ?? new Set<string>();
      set.add(sku);
      feedByProject.set(pid, set);
    }
    const balMap = new Map<string, number>();
    for (const row of feedBalances) {
      const pid = strVal(row.project);
      const sku = strVal(row.sku);
      if (!pid || !sku) continue;
      balMap.set(pid + '/' + sku, Number(row.qty) || 0);
    }
    for (const project of projects) {
      if (!allowedStockSet.has(project.id)) continue;
      const skus = feedByProject.get(project.id);
      if (!skus?.size) {
        project.slagStock = 0;
        continue;
      }
      let total = 0;
      for (const sku of skus) {
        total += balMap.get(project.id + '/' + sku) ?? 0;
      }
      project.slagStock = Number(total.toFixed(3));
    }
  }
  ledgers.forEach((l, i) => {
    projects[i].ledger = {
      shipments: l.salesReceivableTotal,
      paid: l.salesReceivablePaid,
      disposal: l.disposalFeeRevenue,
      purchases: l.rawSlagPurchaseCost,
      revenue: l.totalRevenue,
      cost: l.totalCost,
      feed: l.processedTons,
      net: l.intakeNetTons,
    };
  });
  return result;
}
