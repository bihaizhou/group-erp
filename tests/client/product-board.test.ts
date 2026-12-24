import { expect, test } from 'vitest';
import {
  autoLayout,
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
