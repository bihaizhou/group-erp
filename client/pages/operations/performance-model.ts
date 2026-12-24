import type {
  DailyFlow,
  Horizon,
  Ledger,
  ProjectPerformance,
} from '../../../shared/operations.js';
import { valuesFor } from './product-model.js';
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
