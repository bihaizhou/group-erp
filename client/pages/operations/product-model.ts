import type { SalesProject } from '../execution/use-sales-analytics.js';

export const sources = [
  'day',
  'output',
  'processed',
  'rate',
  'stock',
  'price',
  'qty',
  'amount',
  'futures',
  'perTon',
] as const;
export type Source = (typeof sources)[number];
export type Metric = {
  name: string;
  left: Source;
  op: 'value' | '+' | '-' | '*' | '/';
  right: Source;
  unit: string;
  factor: number;
  digits: number;
  visible: boolean;
};
export type Layout = {
  categories: string[];
  products: { id: string; category: string; visible: boolean }[];
  metrics: Metric[];
};
export type Item = {
  id: string;
  code: string;
  name: string;
  unit: string;
  active: boolean;
};
export type Company = {
  shortName?: string;
  id: string;
  code: string;
  name: string;
  layout: Layout | null;
  version: number;
  products: {
    id: string;
    type: string;
    symbol: string | null;
    day: number | null;
    stock: number | null;
    series: {
      month: string;
      output: number | null;
      inbound?: number | null;
      processed: number | null;
    }[];
  }[];
};
export type Board = {
  date: string;
  periods: string[];
  companies: Company[];
  catalog: Item[];
  access: {
    production: boolean;
    stock: boolean;
    manage: boolean;
    sales: boolean;
  };
};
export type Values = Record<Source, number | null>;
export type Quotes = Map<string, Record<string, number>>;
export const prefix = 'operations.board.';
export const defaultMetric = (left: Source, name: string): Metric => ({
  left,
  name,
  op: 'value',
  right: 'processed',
  unit: '',
  factor: 1,
  digits: ['output', 'day', 'stock', 'rate', 'qty'].includes(left) ? 3 : 2,
  visible: left !== 'processed',
});
export const uses = (m: Metric, keys: Source[]) =>
  keys.includes(m.left) || (m.op !== 'value' && keys.includes(m.right));
export type CardGroup = 'outputMetrics' | 'salesMetrics' | 'allMetrics';

// Classify by the sources in a formula, independent of its display name.
export const cardGroup = (m: Metric): CardGroup =>
  uses(m, ['price', 'qty', 'futures', 'amount', 'perTon'])
    ? 'salesMetrics'
    : 'outputMetrics';

export function calculate(m: Metric, values: Values) {
  const a = values[m.left],
    b = values[m.right];
  if (
    a == null ||
    (m.op !== 'value' && (b == null || (m.op === '/' && b === 0)))
  )
    return null;
  const v =
    m.op === 'value'
      ? a
      : m.op === '+'
        ? a + b!
        : m.op === '-'
          ? a - b!
          : m.op === '*'
            ? a * b!
            : a / b!;
  return Number.isFinite(v * m.factor) ? v * m.factor : null;
}

const METAL_PRODUCT_RE =
  /铜|铝|铁|金属|锌|铅|不锈钢|copper|alumini?um|iron|metal|(?:^|[^a-z])(?:cu|al|fe)(?:[^a-z]|$)/i;
const SAND_PRODUCT_RE = /砂|沙|石|尾渣|sand/i;

/**
 * Fallback product category classifier when `prdUnitMaterials.outputType` is
 * absent. Checks metal keywords before sand keywords so e.g. `铜砂` resolves
 * to `metal` instead of `sand`.
 */
export function inferProductOutputType(
  name?: string | null,
  code?: string | null,
): 'metal' | 'sand' | '' {
  const text = `${name ?? ''} ${code ?? ''}`.trim();
  if (!text) return '';
  if (METAL_PRODUCT_RE.test(text)) return 'metal';
  if (SAND_PRODUCT_RE.test(text)) return 'sand';
  return '';
}

export function autoLayout(
  co: Company,
  sales: SalesProject | undefined,
  t: (key: string) => string,
  catalog?: Map<string, Item>,
): Layout {
  const map = new Map<string, string>();
  for (const p of co.products) {
    const item = catalog?.get(p.id);
    map.set(p.id, p.type || inferProductOutputType(item?.name, item?.code));
  }
  for (const p of sales?.products ?? []) {
    const withType = p as typeof p & { outputType?: string | null };
    const resolved =
      withType.outputType || inferProductOutputType(p.name, p.code);
    if (!map.has(p.id)) {
      map.set(p.id, resolved);
    } else if (!map.get(p.id) && resolved) {
      map.set(p.id, resolved);
    }
  }
  const products = Array.from(map, ([id, type]) => ({
    id,
    category: t(
      prefix +
        (type === 'metal' ? 'metal' : type === 'sand' ? 'sand' : 'other'),
    ),
    visible: true,
  }));
  return {
    products,
    categories: products.length
      ? [...new Set(products.map((p) => p.category))]
      : [t(prefix + 'other')],
    metrics: sources.map((s) => defaultMetric(s, t(prefix + s))),
  };
}

export function valuesFor(
  co: Company,
  sales: SalesProject | undefined,
  item: Item,
  month: string,
  current: string,
  quotes: Quotes,
): Values {
  const p = co.products.find((p) => p.id === item.id);
  const row = p?.series.find((r) => r.month === month);
  const product = sales?.products.find((s) => s.id === item.id);
  const sold = product?.trend.find((r) => r.month === month);
  const output = row?.output ?? null,
    processed = row?.processed ?? null;
  const mass = output == null ? null : massInTons(output, item.unit);
  const price = sold?.price ?? null;
  const sameUnit = !product?.unit || !item.unit || product.unit === item.unit;
  const symbol = product?.symbol ?? p?.symbol;
  return {
    day: month === current ? (p?.day ?? null) : null,
    output,
    processed,
    stock: month === current ? (p?.stock ?? null) : null,
    rate:
      mass !== null && processed && processed > 0
        ? (mass * 100) / processed
        : null,
    price: sameUnit ? price : null,
    qty: sameUnit ? (sold?.qty ?? null) : null,
    amount: sold?.amount ?? null,
    futures: symbol ? (quotes.get(symbol)?.[month] ?? null) : null,
    perTon:
      price !== null &&
      sameUnit &&
      output !== null &&
      processed &&
      processed > 0
        ? (output * price) / processed
        : null,
  };
}
export function massInTons(value: number, unit: string) {
  switch (unit.trim().toLowerCase()) {
    case 't':
    case '吨':
    case 'ton':
    case 'tonne':
      return value;
    case '千克':
    case '公斤':
    case 'kg':
      return value / 1000;
    case '克':
    case 'g':
      return value / 1000000;
    default:
      return null;
  }
}
// Ratios use the corresponding denominator; missing observations never count as zeros.
export function benchmark(
  m: Metric,
  rows: Values[],
  weightedPrice?: number | null,
) {
  if (m.op === 'value' && m.left === 'price' && weightedPrice != null)
    return m.factor * weightedPrice;
  let sum = 0,
    weights = 0;
  for (const row of rows) {
    const v = calculate(m, row);
    if (v === null) continue;
    const weight =
      m.op === 'value' && ['rate', 'perTon'].includes(m.left)
        ? row.processed
        : m.op === 'value' && m.left === 'price'
          ? row.qty
          : 1;
    if (weight != null && weight > 0) {
      sum += v * weight;
      weights += weight;
    }
  }
  return weights ? sum / weights : null;
}

// Summaries group on the material id. Never add ratios or average unlike contracts.
export function projectSummary(layouts: Layout[]): Layout {
  const included = layouts.filter((l) => l.products.some((p) => p.visible));
  const bySku = new Map<string, Layout['products'][number]>();
  for (const l of included)
    for (const p of l.products) if (p.visible) bySku.set(p.id, p);
  const signature = (m: Metric) =>
    JSON.stringify([
      m.name,
      m.left,
      m.op,
      m.op === 'value' ? null : m.right,
      m.factor,
      m.unit,
    ]);
  const keys = included.map(
    (l) => new Set(l.metrics.filter((m) => m.visible).map(signature)),
  );
  const metrics = (included[0]?.metrics ?? []).filter(
    (m) => m.visible && keys.every((s) => s.has(signature(m))),
  );
  return { categories: [], products: [...bySku.values()], metrics };
}

export function projectTotals(
  rows: { values: Values; symbol: string | null; pricedQty?: number | null }[],
): Values {
  const sum = (k: Source) => {
    const amounts = rows.flatMap(({ values }) =>
      values[k] == null ? [] : [values[k]],
    );
    return amounts.length ? amounts.reduce((a, b) => a + b, 0) : null;
  };
  const weighted = (key: 'price' | 'rate' | 'perTon') => {
    let amount = 0,
      weight = 0;
    for (const row of rows) {
      const value = row.values[key];
      const w =
        key === 'price'
          ? (row.pricedQty ?? row.values.qty)
          : row.values.processed;
      if (value == null || w == null || w <= 0) continue;
      amount +=
        key === 'price' && row.values.amount !== null
          ? row.values.amount
          : value * w;
      weight += w;
    }
    return weight > 0 ? amount / weight : null;
  };
  const contracts = new Set(rows.map((r) => r.symbol).filter(Boolean));
  return {
    day: sum('day'),
    output: sum('output'),
    processed: sum('processed'),
    qty: sum('qty'),
    amount: sum('amount'),
    stock: sum('stock'),
    rate: weighted('rate'),
    price: weighted('price'),
    perTon: weighted('perTon'),
    futures:
      contracts.size === 1
        ? (rows.find((r) => r.values.futures !== null)?.values.futures ?? null)
        : null,
  };
}
