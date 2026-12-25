import { expect, test } from 'vitest';
import {
  autoLayout,
  cardGroup,
  inferProductOutputType,
  projectSummary,
  projectTotals,
  benchmark,
  calculate,
  defaultMetric,
  valuesFor,
  type Company,
  type Values,
} from '../../client/pages/operations/product-model.js';
import type { SalesProject } from '../../client/pages/execution/use-sales-analytics.js';

const month = '2026-12';
const co: Company = {
  id: 'a',
  code: 'A',
  name: 'A',
  version: 0,
  layout: null,
  products: [
    {
      id: 'sku',
      type: 'metal',
      day: 50,
      stock: 500,
      symbol: 'AL0',
      series: [{ month, output: 400, processed: 200 }],
    },
  ],
};
const item = {
  id: 'sku',
  name: 'custom aluminium',
  unit: 'kg',
  code: 'AL',
  active: true,
};
const sales = {
  products: [{ ...item, trend: [{ month, price: 10, qty: 12, amount: 120 }] }],
} as SalesProject;
const values = valuesFor(
  co,
  sales,
  item,
  month,
  month,
  new Map([['AL0', { [month]: 20000 }]]),
);
test('independent SKU settings use confirmed material quantities and actual units', () => {
  expect(autoLayout(co, sales, (k) => k).products).toHaveLength(1);
  expect(values).toMatchObject({
    day: 50,
    output: 400,
    processed: 200,
    rate: 0.2,
    price: 10,
    futures: 20000,
    stock: 500,
    perTon: 20,
    qty: 12,
    amount: 120,
  });
  expect(
    valuesFor(co, undefined, item, '2026-10', month, new Map()),
  ).toMatchObject({
    price: null,
    perTon: null,
    day: null,
    output: null,
    stock: null,
  });
  expect(
    valuesFor(co, sales, { ...item, unit: 'box' }, month, month, new Map()),
  ).toMatchObject({ rate: null, qty: null, price: null, perTon: null });
});
test('configured formulas handle missing data and do not divide by zero', () => {
  const metric = {
    ...defaultMetric('qty', 'intensity'),
    op: '/' as const,
    factor: 1000,
  };
  expect(calculate(metric, values)).toBe(60);
  for (const processed of [null, 0])
    expect(calculate(metric, { ...values, processed })).toBeNull();
  expect(calculate(metric, { ...values, qty: null })).toBeNull();
  expect(calculate(metric, { ...values, qty: 0 })).toBe(0);
  expect(calculate({ ...metric, op: '*' }, values)).toBe(2400000);
  expect(calculate({ ...metric, op: '-' }, values)).toBe(-188000);
  expect(calculate({ ...metric, op: '+' }, values)).toBe(212000);
});
test('cross-project ratios are denominator weighted; nullable observations are excluded', () => {
  const rows: Values[] = [
    values,
    { ...values, processed: 600, rate: 1, price: 20, qty: 24 },
    { ...values, rate: null, qty: null, price: null },
  ];
  expect(benchmark(defaultMetric('rate', 'yield'), rows)).toBeCloseTo(0.8);
  expect(benchmark(defaultMetric('price', 'price'), rows, 18.5)).toBe(18.5);
  expect(benchmark(defaultMetric('qty', 'sales'), rows)).toBe(18);
  expect(benchmark(defaultMetric('qty', 'sales'), [])).toBeNull();
});

test('project totals do not combine contracts or average unweighted price and recovery', () => {
  const total = projectTotals([
    { values, pricedQty: 12, symbol: 'AL0' },
    {
      values: {
        ...values,
        day: null,
        output: 2400,
        processed: 600,
        rate: 0.4,
        price: 20,
        amount: 600,
        qty: 45,
        stock: 50,
        perTon: 80,
      },
      pricedQty: 30,
      symbol: 'Z0',
    },
  ]);
  expect(total).toMatchObject({
    day: 50,
    output: 2800,
    stock: 550,
    qty: 57,
    amount: 720,
    perTon: 65,
    futures: null,
  });
  expect(total.price).toBeCloseTo(720 / 42);
  expect(total.rate).toBeCloseTo(0.35);
  expect(projectTotals([])).toMatchObject({
    day: null,
    price: null,
    stock: null,
    output: null,
  });
});
test('different SKUs stay separate and hidden products and inconsistent formulas are excluded', () => {
  const a = autoLayout(co, sales, (k) => k);
  const b = {
    ...a,
    products: [
      ...a.products,
      { ...a.products[0], id: 'other' },
      { ...a.products[0], id: 'hidden', visible: false },
    ],
    metrics: a.metrics.map((m) =>
      m.left === 'output' ? { ...m, factor: 2 } : m,
    ),
  };
  const all = projectSummary([a, b]);
  expect(all.products.map((p) => p.id)).toEqual(['sku', 'other']);
  expect(all.metrics.some((m) => m.left === 'output')).toBe(false);
  expect(all.metrics.some((m) => m.left === 'day')).toBe(true);
});

test('company cards group renamed and calculated indicators by their configured inputs', () => {
  const renamed = defaultMetric('output', 'Sales by name only');
  expect(cardGroup(renamed)).toBe('outputMetrics');
  expect(cardGroup({ ...renamed, op: '*', right: 'price' })).toBe(
    'salesMetrics',
  );
  expect(cardGroup({ ...renamed, op: '/', right: 'processed' })).toBe(
    'outputMetrics',
  );
  expect(cardGroup(defaultMetric('perTon', 'Custom'))).toBe('salesMetrics');
});

test('inferProductOutputType and autoLayout classify all slag products into metal and sand', () => {
  expect(inferProductOutputType('铜砂', 'SLAG-CU-01')).toBe('metal');
  expect(inferProductOutputType('火烧铝', 'SLAG-AL-01')).toBe('metal');
  expect(inferProductOutputType('破碎铁', 'SLAG-FE-01')).toBe('metal');
  expect(inferProductOutputType('铁粉', 'SLAG-FE-02')).toBe('metal');
  expect(inferProductOutputType('细砂', 'SLAG-SAND-01')).toBe('sand');
  expect(inferProductOutputType('粗砂', 'SLAG-SAND-02')).toBe('sand');
  expect(inferProductOutputType('Product A', 'A')).toBe('');

  const salesOnlyCo: Company = {
    id: 'c1',
    code: 'C1',
    name: 'Company 1',
    version: 0,
    layout: null,
    products: [],
  };
  const slagSales = {
    products: [
      { id: '1', name: '铜砂', code: 'CU01', unit: 't', symbol: null, trend: [] },
      { id: '2', name: '火烧铝', code: 'AL01', unit: 't', symbol: null, trend: [] },
      { id: '3', name: '破碎铁', code: 'FE01', unit: 't', symbol: null, trend: [] },
      { id: '4', name: '细砂', code: 'SAND01', unit: 't', symbol: null, trend: [] },
    ],
  } as unknown as SalesProject;
  const layout = autoLayout(salesOnlyCo, slagSales, (k) => k);
  expect(layout.products).toEqual([
    { id: '1', category: 'operations.board.metal', visible: true },
    { id: '2', category: 'operations.board.metal', visible: true },
    { id: '3', category: 'operations.board.metal', visible: true },
    { id: '4', category: 'operations.board.sand', visible: true },
  ]);
});
