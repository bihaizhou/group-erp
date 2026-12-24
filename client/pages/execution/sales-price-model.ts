import { companyNames } from '../../company/company-labels.js';
import { massInTons } from '../operations/product-model.js';
import type { SalesProject } from './use-sales-analytics.js';

export type Scale = 'price' | 'split' | 'index';
export type Point = number | null;
export type PriceRow = {
  id: string;
  label: string;
  full: string;
  search: string;
  prices: Point[];
  quantities: Point[];
  style: number;
};

export function compareProduct(
  projects: SalesProject[],
  product: SalesProject['products'][number],
) {
  const names = companyNames(projects);
  const months = product.trend.map((p) => p.month);
  const contracts = new Set<string>();
  const rows: PriceRow[] = [];
  const mass = massInTons(1, product.unit);
  let incompatible = 0;
  for (const [style, co] of projects.entries()) {
    const item = co.products.find((p) => p.id === product.id);
    if (!item) continue;
    const factor = massInTons(1, item.unit);
    if (
      (factor === null && (mass !== null || item.unit !== product.unit)) ||
      (factor !== null && mass === null)
    ) {
      incompatible++;
      continue;
    }
    if (item.symbol) contracts.add(item.symbol);
    const byMonth = new Map(item.trend.map((p) => [p.month, p]));
    const quantities: Point[] = [];
    const prices: Point[] = [];
    for (const month of months) {
      const point = byMonth.get(month);
      const q = point?.pricedQty;
      const quantity = q != null && q > 0 ? q * (factor ?? 1) : null;
      quantities.push(quantity);
      // Prefer the line amount over a rounded per-kg quote when converting to tons.
      prices.push(
        point?.price == null
          ? null
          : quantity && point.amount != null
            ? point.amount / quantity
            : point.price / (factor ?? 1),
      );
    }
    rows.push({ id: co.id, ...names.get(co.id)!, prices, quantities, style });
  }
  const symbol =
    contracts.size === 1 && mass !== null ? [...contracts][0] : null;
  return { rows, months, mass, contracts, symbol, incompatible };
}

export function initialSelection(rows: PriceRow[], current: string) {
  const available = rows.filter((row) => row.prices.some((v) => v !== null));
  return [
    ...available.filter((row) => row.id === current),
    ...available.filter((row) => row.id !== current),
  ]
    .slice(0, 3)
    .map((row) => row.id);
}

export function monthlyChange(values: Point[], index: number) {
  const now = values[index],
    previous = values[index - 1];
  return now == null || previous == null || previous <= 0
    ? null
    : (now / previous - 1) * 100;
}

export function priceStats(row: PriceRow, quotes: Point[], i: number) {
  const price = row.prices[i],
    prev = row.prices[i - 1],
    future = quotes[i];
  const change = monthlyChange(row.prices, i),
    market = monthlyChange(quotes, i);
  return {
    price,
    delta: price != null && prev != null ? price - prev : null,
    ratio:
      price != null && future != null && future > 0
        ? (100 * price) / future
        : null,
    gap: change != null && market != null ? change - market : null,
    quantity: row.quantities[i],
  };
}

export function indexed(series: Point[][]) {
  const base =
    series[0]?.findIndex((_, j) =>
      series.every((values) => (values[j] ?? 0) > 0),
    ) ?? -1;
  return {
    base,
    values: series.map((line) =>
      line.map((v) => (v == null || base < 0 ? null : (v * 100) / line[base]!)),
    ),
  };
}
