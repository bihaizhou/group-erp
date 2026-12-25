import type {
  DailyFlow,
  Horizon,
  Ledger,
  ProjectPerformance,
} from '../../../shared/operations.js';
import { massInTons, valuesFor } from './product-model.js';
import type { useProductSnapshot } from './use-product-snapshot.js';

export const shiftDate = (base: string, days: number) => {
  const value = new Date(base + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

export const ratio = (a: number | null, b: number | null, scale = 1) =>
  a == null || b == null || b <= 0 ? null : (a * scale) / b;

function sum(values: (number | null | undefined)[]) {
  let total: number | null = null;
  for (const v of values) if (v != null) total = (total ?? 0) + v;
  return total;
}

function production(days: DailyFlow[]) {
  const processed = sum(days.map((d) => d.work?.processed));
  const metal = sum(days.map((d) => d.work?.metal));
  const runtime = sum(days.map((d) => d.work?.runtime));
  return {
    intake: sum(days.map((d) => d.intake)),
    processed,
    metal,
    sand: sum(days.map((d) => d.work?.sand)),
    rate: ratio(metal, processed, 100),
    hourly: ratio(processed, runtime, 60),
    stopped: sum(days.map((d) => d.work?.stopped)),
    pending: sum(days.map((d) => d.pending)) ?? 0,
  };
}

export function trendFor(projects: ProjectPerformance[], date: string) {
  const series = new Map<string, DailyFlow[]>();
  for (const p of projects)
    for (const d of p.days) {
      const values = series.get(d.date) ?? [];
      values.push(d);
      series.set(d.date, values);
    }
  return Array.from({ length: 30 }, (_, i) => {
    const key = shiftDate(date, i - 29);
    const { intake, processed } = production(series.get(key) ?? []);
    return { date: key, weighbillTons: intake, processedTons: processed };
  });
}

function ledgerFor(projects: ProjectPerformance[]) {
  if (!projects.length || projects.some((p) => !p.ledger)) return null;
  const total = (key: keyof Ledger) =>
    projects.reduce((s, p) => s + p.ledger![key], 0);
  const base = Math.max(total('feed'), total('net'));
  const revenue = total('revenue'),
    cost = total('cost');
  return {
    revenue,
    cost,
    base,
    margin: ratio(revenue - cost, base),
    shipments: total('shipments'),
    paid: total('paid'),
    disposal: total('disposal'),
    purchases: total('purchases'),
    unitCost: ratio(cost, base),
    unitRevenue: ratio(revenue, base),
  };
}

export function summarize(
  projects: ProjectPerformance[],
  date: string,
  horizon: Horizon = 'month',
) {
  const prev = shiftDate(date, -1);
  const begin =
    horizon === 'year'
      ? date.slice(0, 4) + '-01-01'
      : horizon === 'month'
        ? date.slice(0, 7) + '-01'
        : date;
  const days = projects.flatMap((p) => p.days).filter((d) => d.date <= date);
  const period = production(days.filter((d) => d.date >= begin));
  const day = production(days.filter((d) => d.date === date));
  const previous = production(days.filter((d) => d.date === prev));
  const covered = (dt: string) =>
    projects.filter((p) => p.days.some((d) => d.date === dt && d.work)).length;
  const count = covered(date);
  const goals = projects
    .map((p) => p.target)
    .filter((n): n is number => n != null && n > 0);
  const target =
    goals.length === projects.length && horizon === 'month' ? sum(goals) : null;
  const completion = ratio(period.processed, target, 100);
  const elapsed = Number(date.slice(-2));
  const daysInMonth = new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0),
  ).getUTCDate();
  const pace = (elapsed * 100) / daysInMonth;
  const gap =
    target != null && period.processed != null
      ? Math.max(0, target - period.processed)
      : null;
  const remaining = daysInMonth - elapsed;
  const rateTarget =
    projects.length === 1 && horizon === 'month'
      ? projects[0].rateTarget
      : null;
  return {
    period,
    day,
    previous,
    count,
    producing: projects
      .filter((p) =>
        p.days.some(
          (d) =>
            d.date >= begin && d.date <= date && (d.work?.processed ?? 0) > 0,
        ),
      )
      .map((p) => p.id),
    target,
    goalCount: goals.length,
    rateTarget,
    total: projects.length,
    completion,
    pace,
    remaining,
    gap,
    required: ratio(gap, remaining),
    ledger: ledgerFor(projects),
  };
}

export type Totals = ReturnType<typeof summarize>;
export type Snapshot = ReturnType<typeof useProductSnapshot>;
export type Contribution = {
  project: string;
  id: string;
  name: string;
  output: number;
  processed: number | null;
  unit: string;
  price: number | null;
  value: number | null;
  stock: number | null;
  qty: number | null;
};

// Apply each project's own SKU price before adding values. Use processed tons
// from confirmed shifts once per project, independent of the number of SKUs.
export function productsFor(
  snapshot: Snapshot,
  projects: ProjectPerformance[],
) {
  const products: Contribution[] = [];
  if (
    !snapshot.data?.access.production ||
    !snapshot.wantSales ||
    snapshot.payload?.priceMasked
  )
    return products;
  for (const co of snapshot.companies) {
    if (!projects.some((p) => p.id === co.id)) continue;
    const layout = snapshot.layouts.get(co.id);
    if (!layout) continue;
    for (const p of layout.products) {
      const item = snapshot.catalog.get(p.id);
      if (!p.visible || !item) continue;
      const { price, output, stock, qty, processed } = valuesFor(
        co,
        snapshot.sale(co.id),
        item,
        snapshot.current,
        snapshot.current,
        snapshot.quotes,
      );
      if (output == null || output <= 0) continue;
      products.push({
        project: co.id,
        id: item.id,
        name: item.name || item.code,
        unit: item.unit,
        price,
        output,
        processed,
        stock,
        qty,
        value: price != null ? price * output : null,
      });
    }
  }
  return products.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
}

export function valuation(products: Contribution[], processed: number | null) {
  const missing = products.filter((p) => p.value == null).length;
  const priced = sum(products.map((p) => p.value));
  return { missing, priced, perTon: missing ? null : ratio(priced, processed) };
}

export function priorMonth(date: string) {
  const last = shiftDate(date.slice(0, 7) + '-01', -1);
  return (
    last.slice(0, 8) +
    (date.slice(8) < last.slice(8) ? date.slice(8) : last.slice(8))
  );
}

// A two-step substitution for comparable project/SKU pairs. Hold last month's
// price fixed first, then apply this month's price to this month's yield.
export function changesFor(current: Contribution[], previous: Contribution[]) {
  const index = new Map(previous.map((p) => [p.project + '/' + p.id, p]));
  return current
    .flatMap((p) => {
      const before = index.get(p.project + '/' + p.id);
      if (
        !before ||
        before.unit !== p.unit ||
        before.price === null ||
        p.price === null
      )
        return [];
      const a = ratio(before.output, before.processed),
        b = ratio(p.output, p.processed);
      if (a == null || b == null) return [];
      const yieldChange = (b - a) * before.price,
        priceChange = (p.price - before.price) * b;
      return [
        {
          ...p,
          yieldChange,
          priceChange,
          difference: yieldChange + priceChange,
        },
      ];
    })
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}

export type DailyMetric = 'processed' | 'intake' | 'rate' | 'hourly';

function dailyMetricValue(
  day: DailyFlow | undefined,
  metric: DailyMetric,
): number | null {
  if (!day) return null;
  if (metric === 'intake') return day.intake;
  if (!day.work) return null;
  if (metric === 'processed') return day.work.processed;
  if (metric === 'rate') return ratio(day.work.metal, day.work.processed, 100);
  return ratio(day.work.processed, day.work.runtime, 60);
}

function hasEnoughReference(
  allProjects: ProjectPerformance[],
  visibleProjects: ProjectPerformance[],
  hasData: (project: ProjectPerformance) => boolean,
) {
  if (allProjects.length <= 1) return false;
  if (visibleProjects.length === 1) {
    const only = visibleProjects[0].id;
    return allProjects.some((p) => p.id !== only && hasData(p));
  }
  return allProjects.filter(hasData).length >= 2;
}

/**
 * Builds per-project daily series for charts and computes the consolidated
 * group benchmark exclusively as a dashed reference line on the same scale:
 * - Volume metrics use the daily mean across reporting projects.
 * - Ratio metrics use the throughput/runtime-weighted consolidated value.
 */
export function projectDailySeries(
  allProjects: ProjectPerformance[],
  visibleProjects: ProjectPerformance[],
  date: string,
  days: number,
  metric: DailyMetric,
) {
  const dates = Array.from({ length: days }, (_, i) =>
    shiftDate(date, i - days + 1),
  );
  const byProject = new Map(
    allProjects.map((p) => [p.id, new Map(p.days.map((d) => [d.date, d]))]),
  );
  const series = visibleProjects.map((p) => {
    const map = byProject.get(p.id) ?? new Map(p.days.map((d) => [d.date, d]));
    const values = dates.map((dt) => dailyMetricValue(map.get(dt), metric));
    const total = values.reduce<number>(
      (acc, v) => acc + (v != null ? v : 0),
      0,
    );
    const hasData = values.some((v) => v !== null);
    return { id: p.id, values, hasData, total };
  });
  const hasAnyInWindow = (p: ProjectPerformance) => {
    const map = byProject.get(p.id);
    return dates.some((dt) => dailyMetricValue(map?.get(dt), metric) !== null);
  };
  const allowRef = hasEnoughReference(
    allProjects,
    visibleProjects,
    hasAnyInWindow,
  );
  const reference: (number | null)[] = dates.map((dt) => {
    if (!allowRef) return null;
    const matched = allProjects
      .map((p) => byProject.get(p.id)?.get(dt))
      .filter((d): d is DailyFlow => Boolean(d));
    if (metric === 'rate') {
      const processed = sum(matched.map((d) => d.work?.processed));
      const metal = sum(matched.map((d) => d.work?.metal));
      return ratio(metal, processed, 100);
    }
    if (metric === 'hourly') {
      const processed = sum(matched.map((d) => d.work?.processed));
      const runtime = sum(matched.map((d) => d.work?.runtime));
      return ratio(processed, runtime, 60);
    }
    const vals = matched
      .map((d) => dailyMetricValue(d, metric))
      .filter((v): v is number => v !== null);
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  });
  return {
    dates,
    projects: series,
    reference,
    hasReference: allowRef && reference.some((v) => v !== null),
    activeCount: series.filter((s) => s.hasData).length,
  };
}

export type ProjectComparisonRow = {
  id: string;
  processed: number | null;
  intake: number | null;
  slagStock: number | null;
  metal: number | null;
  sand: number | null;
  recovery: number | null;
  target: number | null;
  targetPct: number | null;
  hourly: number | null;
  stopped: number | null;
  value: number | null;
  revenue: number | null;
  cost: number | null;
  paid: number | null;
  balance: number | null;
  unitRevenue: number | null;
  unitCost: number | null;
  margin: number | null;
};

export type ProjectComparisonReferences = {
  processed: number | null;
  intake: number | null;
  slagStock: number | null;
  target: number | null;
  recovery: number | null;
  targetPct: number | null;
  hourly: number | null;
  value: number | null;
  revenue: number | null;
  cost: number | null;
  paid: number | null;
  unitRevenue: number | null;
  unitCost: number | null;
  margin: number | null;
};

function meanOf(values: (number | null)[]) {
  const valid = values.filter((v): v is number => v !== null);
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
}

/**
 * Computes per-project period metrics and consolidated group reference lines
 * across all authorized projects. Consolidated figures are returned solely as
 * `references` for chart markLines.
 */
export function projectComparison(
  allProjects: ProjectPerformance[],
  visibleProjects: ProjectPerformance[],
  products: Contribution[],
  date: string,
  horizon: Horizon,
) {
  const toRow = (p: ProjectPerformance): ProjectComparisonRow => {
    const s = summarize([p], date, horizon);
    const val =
      horizon === 'month'
        ? valuation(
            products.filter((v) => v.project === p.id),
            s.period.processed,
          ).perTon
        : null;
    return {
      id: p.id,
      processed: s.period.processed,
      intake: s.period.intake,
      slagStock: p.slagStock ?? null,
      metal: s.period.metal,
      sand: s.period.sand,
      recovery: s.period.rate,
      target: horizon === 'month' ? p.target : null,
      targetPct: horizon === 'month' ? s.completion : null,
      hourly: s.period.hourly,
      stopped: s.period.stopped,
      value: val,
      revenue: s.ledger?.revenue ?? null,
      cost: s.ledger?.cost ?? null,
      paid: s.ledger?.paid ?? null,
      balance: s.ledger ? s.ledger.revenue - s.ledger.cost : null,
      unitRevenue: s.ledger?.unitRevenue ?? null,
      unitCost: s.ledger?.unitCost ?? null,
      margin: s.ledger?.margin ?? null,
    };
  };
  const allRows = allProjects.map(toRow);
  const byId = new Map(allRows.map((r) => [r.id, r]));
  const rows = visibleProjects.map((p) => byId.get(p.id) ?? toRow(p));
  const enough = (pick: (r: ProjectComparisonRow) => number | null) =>
    hasEnoughReference(
      allProjects,
      visibleProjects,
      (p) => pick(byId.get(p.id)!) !== null,
    );
  const groupTotals = summarize(allProjects, date, horizon);
  const targeted = allRows.filter(
    (r) => r.target != null && r.target > 0 && r.processed != null,
  );
  const valued = allProjects
    .map((p) => {
      const r = byId.get(p.id)!;
      const v = valuation(
        products.filter((item) => item.project === p.id),
        r.processed,
      );
      return v.perTon != null && v.priced != null && r.processed != null
        ? { priced: v.priced, processed: r.processed }
        : null;
    })
    .filter((x): x is { priced: number; processed: number } => Boolean(x));
  const ledgerProjects = allProjects.filter(
    (p) =>
      p.ledger &&
      (p.ledger.revenue || p.ledger.cost || p.ledger.feed || p.ledger.net),
  );
  const groupLedger = ledgerFor(ledgerProjects);
  const references: ProjectComparisonReferences = {
    processed: enough((r) => r.processed)
      ? meanOf(allRows.map((r) => r.processed))
      : null,
    intake: enough((r) => r.intake)
      ? meanOf(allRows.map((r) => r.intake))
      : null,
    slagStock: enough((r) => r.slagStock)
      ? meanOf(allRows.map((r) => r.slagStock))
      : null,
    target:
      horizon === 'month' && enough((r) => r.target)
        ? meanOf(allRows.map((r) => r.target))
        : null,
    recovery: enough((r) => r.recovery) ? groupTotals.period.rate : null,
    targetPct:
      horizon === 'month' && enough((r) => r.targetPct)
        ? ratio(
            sum(targeted.map((r) => r.processed)),
            sum(targeted.map((r) => r.target)),
            100,
          )
        : null,
    hourly: enough((r) => r.hourly) ? groupTotals.period.hourly : null,
    value:
      horizon === 'month' && enough((r) => r.value)
        ? ratio(
            sum(valued.map((v) => v.priced)),
            sum(valued.map((v) => v.processed)),
          )
        : null,
    revenue: enough((r) => r.revenue)
      ? meanOf(allRows.map((r) => r.revenue))
      : null,
    cost: enough((r) => r.cost) ? meanOf(allRows.map((r) => r.cost)) : null,
    paid: enough((r) => r.paid) ? meanOf(allRows.map((r) => r.paid)) : null,
    unitRevenue: enough((r) => r.unitRevenue)
      ? (groupLedger?.unitRevenue ?? null)
      : null,
    unitCost: enough((r) => r.unitCost)
      ? (groupLedger?.unitCost ?? null)
      : null,
    margin: enough((r) => r.margin) ? (groupLedger?.margin ?? null) : null,
  };
  return {
    rows,
    references,
    pace: groupTotals.pace,
    horizon,
  };
}

export type MetalProductRow = {
  projectId: string;
  rate: number;
  output: number;
  outputTons: number;
  processed: number;
};

export type MetalProductGroup = {
  id: string;
  code: string;
  name: string;
  unit: string;
  rows: MetalProductRow[];
  referenceRate: number | null;
  contributorCount: number;
};

/**
 * Separates metal products by SKU so each metal (e.g., copper sand, iron
 * concentrate, aluminum granules) is compared independently across projects
 * rather than being merged into a meaningless combined metal recovery rate.
 * Consolidated recovery appears solely as `referenceRate` per metal SKU.
 */
export function metalProductRates(
  snapshot: Snapshot,
  allProjects: ProjectPerformance[],
  visibleProjects: ProjectPerformance[],
  metalCategoryLabel: string,
): MetalProductGroup[] {
  if (!snapshot.data?.access.production) return [];
  const allIds = new Set(allProjects.map((p) => p.id));
  const visibleIds = new Set(visibleProjects.map((p) => p.id));
  const bySku = new Map<
    string,
    {
      id: string;
      code: string;
      name: string;
      unit: string;
      allEntries: MetalProductRow[];
    }
  >();

  for (const co of snapshot.companies) {
    if (!allIds.has(co.id)) continue;
    const layout = snapshot.layouts.get(co.id);
    if (!layout) continue;
    for (const lp of layout.products) {
      if (!lp.visible) continue;
      const item = snapshot.catalog.get(lp.id);
      if (!item || massInTons(1, item.unit) === null) continue;
      const rawProd = co.products.find((p) => p.id === lp.id);
      const isMetal =
        rawProd?.type === 'metal' ||
        (rawProd?.type !== 'sand' && lp.category === metalCategoryLabel);
      if (!isMetal) continue;
      const vals = valuesFor(
        co,
        snapshot.sale(co.id),
        item,
        snapshot.current,
        snapshot.current,
        snapshot.quotes,
      );
      if (
        vals.rate == null ||
        vals.output == null ||
        vals.processed == null ||
        vals.processed <= 0
      )
        continue;
      const outputTons = massInTons(vals.output, item.unit);
      if (outputTons == null) continue;
      let bucket = bySku.get(item.id);
      if (!bucket) {
        bucket = {
          id: item.id,
          code: item.code,
          name: item.name || item.code,
          unit: item.unit,
          allEntries: [],
        };
        bySku.set(item.id, bucket);
      }
      bucket.allEntries.push({
        projectId: co.id,
        rate: vals.rate,
        output: vals.output,
        outputTons,
        processed: vals.processed,
      });
    }
  }

  const groups: MetalProductGroup[] = [];
  for (const bucket of bySku.values()) {
    const visibleEntries = bucket.allEntries
      .filter((e) => visibleIds.has(e.projectId))
      .sort((a, b) => b.rate - a.rate);
    if (!visibleEntries.length) continue;
    const allowRef =
      visibleProjects.length === 1
        ? bucket.allEntries.some((e) => e.projectId !== visibleProjects[0].id)
        : bucket.allEntries.length >= 2;
    const referenceRate = allowRef
      ? ratio(
          sum(bucket.allEntries.map((e) => e.outputTons)),
          sum(bucket.allEntries.map((e) => e.processed)),
          100,
        )
      : null;
    groups.push({
      id: bucket.id,
      code: bucket.code,
      name: bucket.name,
      unit: bucket.unit,
      rows: visibleEntries,
      referenceRate,
      contributorCount: bucket.allEntries.length,
    });
  }
  return groups.sort(
    (a, b) =>
      b.contributorCount - a.contributorCount || a.code.localeCompare(b.code),
  );
}

export type ProductFlowRow = {
  projectId: string;
  inbound: number | null;
  output: number | null;
  sales: number | null;
  stock: number | null;
  rate: number | null;
  outputTons: number | null;
  processed: number | null;
};

export type ProductFlowGroup = {
  id: string;
  code: string;
  name: string;
  unit: string;
  isMetal: boolean;
  rows: ProductFlowRow[];
  references: {
    inbound: number | null;
    sales: number | null;
    stock: number | null;
    rate: number | null;
  };
  contributorCount: number;
};

/**
 * Groups per-product monthly inbound, monthly sales, current stock, and
 * recovery rate separately by SKU (metal products first, never merging
 * different metals into a combined metal rate). Consolidated values appear
 * strictly in `references` for dynamic dashed benchmark lines.
 */
export function productFlowGroups(
  snapshot: Snapshot,
  allProjects: ProjectPerformance[],
  visibleProjects: ProjectPerformance[],
  metalCategoryLabel: string,
): ProductFlowGroup[] {
  const allIds = new Set(allProjects.map((p) => p.id));
  const visibleIds = new Set(visibleProjects.map((p) => p.id));
  const bySku = new Map<
    string,
    {
      id: string;
      code: string;
      name: string;
      unit: string;
      isMetal: boolean;
      allEntries: ProductFlowRow[];
    }
  >();

  for (const co of snapshot.companies) {
    if (!allIds.has(co.id)) continue;
    const layout = snapshot.layouts.get(co.id);
    if (!layout) continue;
    for (const lp of layout.products) {
      if (!lp.visible) continue;
      const item = snapshot.catalog.get(lp.id);
      if (!item) continue;
      const rawProd = co.products.find((p) => p.id === lp.id);
      const isMetal =
        rawProd?.type === 'metal' ||
        (rawProd?.type !== 'sand' && lp.category === metalCategoryLabel);
      const vals = valuesFor(
        co,
        snapshot.sale(co.id),
        item,
        snapshot.current,
        snapshot.current,
        snapshot.quotes,
      );
      const periodEntry = rawProd?.series.find(
        (r) => r.month === snapshot.current,
      );
      const inbound =
        periodEntry && periodEntry.inbound !== undefined
          ? periodEntry.inbound
          : vals.output;
      const hasAny =
        inbound != null ||
        vals.qty != null ||
        vals.stock != null ||
        vals.rate != null;
      if (!hasAny) continue;
      const outputTons =
        vals.output != null ? massInTons(vals.output, item.unit) : null;
      let bucket = bySku.get(item.id);
      if (!bucket) {
        bucket = {
          id: item.id,
          code: item.code,
          name: item.name || item.code,
          unit: item.unit,
          isMetal,
          allEntries: [],
        };
        bySku.set(item.id, bucket);
      } else if (isMetal) {
        bucket.isMetal = true;
      }
      bucket.allEntries.push({
        projectId: co.id,
        inbound,
        output: vals.output,
        sales: vals.qty,
        stock: vals.stock,
        rate: vals.rate,
        outputTons,
        processed: vals.processed,
      });
    }
  }

  const enoughEntries = (
    entries: ProductFlowRow[],
    pick: (r: ProductFlowRow) => number | null,
  ) => {
    if (visibleProjects.length === 1) {
      const only = visibleProjects[0].id;
      return entries.some((e) => e.projectId !== only && pick(e) != null);
    }
    return entries.filter((e) => pick(e) != null).length >= 2;
  };

  const groups: ProductFlowGroup[] = [];
  for (const bucket of bySku.values()) {
    const visibleEntries = bucket.allEntries
      .filter((e) => visibleIds.has(e.projectId))
      .sort(
        (a, b) =>
          (b.inbound ?? b.output ?? -1) - (a.inbound ?? a.output ?? -1) ||
          (b.rate ?? -1) - (a.rate ?? -1),
      );
    if (!visibleEntries.length) continue;
    const rateEntries = bucket.allEntries.filter(
      (e) => e.outputTons != null && e.processed != null && e.processed > 0,
    );
    const allowRateRef =
      visibleProjects.length === 1
        ? rateEntries.some((e) => e.projectId !== visibleProjects[0].id)
        : rateEntries.length >= 2;
    groups.push({
      id: bucket.id,
      code: bucket.code,
      name: bucket.name,
      unit: bucket.unit,
      isMetal: bucket.isMetal,
      rows: visibleEntries,
      references: {
        inbound: enoughEntries(bucket.allEntries, (e) => e.inbound)
          ? meanOf(bucket.allEntries.map((e) => e.inbound))
          : null,
        sales: enoughEntries(bucket.allEntries, (e) => e.sales)
          ? meanOf(bucket.allEntries.map((e) => e.sales))
          : null,
        stock: enoughEntries(bucket.allEntries, (e) => e.stock)
          ? meanOf(bucket.allEntries.map((e) => e.stock))
          : null,
        rate: allowRateRef
          ? ratio(
              sum(rateEntries.map((e) => e.outputTons)),
              sum(rateEntries.map((e) => e.processed)),
              100,
            )
          : null,
      },
      contributorCount: bucket.allEntries.length,
    });
  }
  return groups.sort(
    (a, b) =>
      Number(b.isMetal) - Number(a.isMetal) ||
      b.contributorCount - a.contributorCount ||
      a.code.localeCompare(b.code),
  );
}
