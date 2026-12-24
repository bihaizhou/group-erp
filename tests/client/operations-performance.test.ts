import { expect, it } from 'vitest';
import {
  changesFor,
  priorMonth,
  summarize,
  trendFor,
  valuation,
  type Contribution,
} from '../../client/pages/operations/performance-model.js';
import type { ProjectPerformance } from '../../shared/operations.js';

const date = '2024-02-28';
const project = (
  id: string,
  processed: number,
  metal: number,
  net: number,
): ProjectPerformance => ({
  id,
  code: id,
  name: id,
  shifts: [],
  target: 500,
  rateTarget: 4,
  days: [
    {
      date,
      work: { reports: 1, processed, metal, runtime: 60, stopped: 5, sand: 10 },
      intake: net,
      pending: 0,
    },
  ],
  ledger: {
    shipments: 100,
    paid: 50,
    disposal: 0,
    purchases: 0,
    revenue: 100,
    cost: 40,
    feed: processed,
    net,
  },
});
it('weights project rates by throughput and consolidates the ledger before dividing', () => {
  const a = project('a', 100, 5, 140),
    b = project('b', 300, 3, 200);
  const group = summarize([a, b], date);
  expect(group.period.rate).toBe(2);
  expect(group.producing).toEqual(['a', 'b']);
  expect(group.period.hourly).toBe(200);
  expect(group.ledger?.margin).toBe(0.3);
  expect(group.ledger?.base).toBe(400);
  expect(group.completion).toBe(40);
  expect(group.required).toBe(600);
  expect(group.remaining).toBe(1);
  expect(summarize([a, b], '2024-02-29').required).toBeNull();
  expect(summarize([a, { ...b, target: null }], date).completion).toBeNull();
  expect(summarize([a, { ...b, ledger: null }], date).ledger).toBeNull();
});
it('keeps reported zero distinct from missing data and respects the selected period', () => {
  const a = project('a', 0, 0, 0);
  a.days.push({ ...project('b', 45, 1, 20).days[0], date: '2024-01-31' });
  const flow = trendFor([a], date);
  expect(flow).toHaveLength(30);
  expect(flow.at(-1)?.processedTons).toBe(0);
  expect(flow.at(-2)?.processedTons).toBeNull();
  expect(summarize([a], date).period.rate).toBeNull();
  expect(summarize([a], date).period.processed).toBe(0);
  expect(summarize([a], date, 'year').period.processed).toBe(45);
  expect(summarize([a], date, 'year').completion).toBeNull();
  expect(summarize([a], date).ledger?.margin).toBeNull();
});
it('withholds the combined value when an output has no price', () => {
  const a: Contribution = {
    project: 'a',
    id: 'a',
    name: 'A',
    output: 2,
    processed: 10,
    unit: 't',
    price: 30,
    value: 60,
    stock: 1,
    qty: 1,
  };
  expect(valuation([a, { ...a, id: 'b', value: 40 }], 10).perTon).toBe(10);
  expect(
    valuation([a, { ...a, id: 'b', price: null, value: null }], 10),
  ).toEqual({ missing: 1, priced: 60, perTon: null });
  expect(valuation([], 10).perTon).toBeNull();
});

it('compares the same elapsed month and separates yield and price changes without crossing project boundaries', () => {
  expect(priorMonth('2024-03-31')).toBe('2024-02-29');
  expect(priorMonth('2026-01-02')).toBe('2025-12-02');
  const a: Contribution = {
    project: 'a',
    id: 'a',
    name: 'A',
    output: 2,
    processed: 10,
    unit: 't',
    price: 30,
    value: 60,
    stock: 1,
    qty: 1,
  };
  const [delta] = changesFor(
    [{ ...a, price: 45, output: 3, value: 135 }],
    [a, { ...a, project: 'b', price: 70 }],
  );
  expect(delta.priceChange).toBeCloseTo(4.5);
  expect(delta.yieldChange).toBeCloseTo(3);
  expect(delta.difference).toBeCloseTo(7.5);
  expect(changesFor([a], [{ ...a, unit: 'kg' }])).toEqual([]);
});
