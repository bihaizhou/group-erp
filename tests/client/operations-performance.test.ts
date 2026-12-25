import { expect, it } from 'vitest';
import {
  changesFor,
  metalProductRates,
  priorMonth,
  productFlowGroups,
  projectComparison,
  projectDailySeries,
  summarize,
  trendFor,
  valuation,
  type Contribution,
  type Snapshot,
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

it('plots each project daily series separately and exposes consolidated values only as a reference line', () => {
  const a = project('a', 100, 5, 140),
    b = project('b', 300, 3, 200),
    empty = { ...project('c', 0, 0, 0), days: [] };
  const vol = projectDailySeries(
    [a, b, empty],
    [a, b, empty],
    date,
    7,
    'processed',
  );
  expect(vol.activeCount).toBe(2);
  expect(vol.hasReference).toBe(true);
  expect(vol.projects.find((p) => p.id === 'a')?.values.at(-1)).toBe(100);
  expect(vol.projects.find((p) => p.id === 'b')?.values.at(-1)).toBe(300);
  expect(vol.projects.find((p) => p.id === 'c')?.hasData).toBe(false);
  expect(vol.reference.at(-1)).toBe(200);

  const rateSeries = projectDailySeries([a, b], [a, b], date, 7, 'rate');
  expect(rateSeries.hasReference).toBe(true);
  // Weighted recovery: (5 + 3) / (100 + 300) * 100 = 2%
  expect(rateSeries.reference.at(-1)).toBe(2);

  // Only one project with data => no duplicate reference line
  const solo = projectDailySeries([a, empty], [a, empty], date, 7, 'processed');
  expect(solo.hasReference).toBe(false);

  // Single-project view still receives the consolidated reference when peers have data
  const singleWithPeer = projectDailySeries([a, b], [a], date, 7, 'rate');
  expect(singleWithPeer.hasReference).toBe(true);
  expect(singleWithPeer.projects).toHaveLength(1);
  expect(singleWithPeer.reference.at(-1)).toBe(2);
});

it('computes per-project comparison rows and consolidated reference lines separately', () => {
  const a = { ...project('a', 100, 5, 140), slagStock: 300 },
    b = { ...project('b', 300, 3, 200), slagStock: 500 };
  const products: Contribution[] = [
    {
      project: 'a',
      id: 'sku-1',
      name: 'Iron',
      output: 5,
      processed: 100,
      unit: 't',
      price: 1000,
      value: 5000,
      stock: 1,
      qty: 1,
    },
    {
      project: 'b',
      id: 'sku-1',
      name: 'Iron',
      output: 3,
      processed: 300,
      unit: 't',
      price: 1000,
      value: 3000,
      stock: 1,
      qty: 1,
    },
  ];
  const comp = projectComparison([a, b], [a, b], products, date, 'month');
  expect(comp.rows).toHaveLength(2);
  expect(comp.rows[0]).toMatchObject({
    id: 'a',
    processed: 100,
    slagStock: 300,
    recovery: 5,
    value: 50,
  });
  expect(comp.rows[1]).toMatchObject({
    id: 'b',
    processed: 300,
    slagStock: 500,
    recovery: 1,
    value: 10,
  });
  expect(comp.references.processed).toBe(200);
  expect(comp.references.slagStock).toBe(400);
  expect(comp.references.target).toBe(500);
  expect(comp.references.recovery).toBe(2);
  expect(comp.references.value).toBe(20);
  expect(comp.references.margin).toBe(0.3);
  expect(comp.references.targetPct).toBe(40);
});

it('builds per-product flow, stock and recovery groups with independent metric references', () => {
  const a = project('a', 100, 5, 140),
    b = project('b', 300, 3, 200);
  const month = '2024-02';
  const catalog = new Map([
    [
      'cu',
      { id: 'cu', code: 'CU', name: 'Copper sand', unit: 't', active: true },
    ],
    ['sd', { id: 'sd', code: 'SD', name: 'Sand', unit: 't', active: true }],
  ]);
  const layout = {
    categories: ['Metals', 'Sand'],
    products: [
      { id: 'sd', category: 'Sand', visible: true },
      { id: 'cu', category: 'Metals', visible: true },
    ],
    metrics: [],
  };
  const companies = [
    {
      id: 'a',
      code: 'A',
      name: 'Plant A',
      layout: null,
      version: 0,
      products: [
        {
          id: 'cu',
          type: 'metal',
          symbol: null,
          day: null,
          stock: 20,
          series: [{ month, output: 1, inbound: 0.9, processed: 100 }],
        },
        {
          id: 'sd',
          type: 'sand',
          symbol: null,
          day: null,
          stock: 100,
          series: [{ month, output: 60, inbound: 58, processed: 100 }],
        },
      ],
    },
    {
      id: 'b',
      code: 'B',
      name: 'Plant B',
      layout: null,
      version: 0,
      products: [
        {
          id: 'cu',
          type: 'metal',
          symbol: null,
          day: null,
          stock: 40,
          series: [{ month, output: 3, inbound: 2.9, processed: 300 }],
        },
      ],
    },
  ];
  const salesMap = new Map([
    [
      'a',
      {
        products: [
          {
            id: 'cu',
            unit: 't',
            trend: [{ month, price: 50000, qty: 0.8, amount: 40000 }],
          },
        ],
      },
    ],
    [
      'b',
      {
        products: [
          {
            id: 'cu',
            unit: 't',
            trend: [{ month, price: 50000, qty: 2.4, amount: 120000 }],
          },
        ],
      },
    ],
  ]);
  const fakeSnapshot = {
    data: {
      access: { production: true, stock: true, sales: true, manage: false },
    },
    companies,
    layouts: new Map([
      ['a', layout],
      ['b', layout],
    ]),
    catalog,
    sale: (id: string) => salesMap.get(id),
    quotes: new Map(),
    current: month,
  } as unknown as Snapshot;

  const groups = productFlowGroups(fakeSnapshot, [a, b], [a, b], 'Metals');
  // Metal products sort ahead of sand even if sand was listed first.
  expect(groups.map((g) => g.id)).toEqual(['cu', 'sd']);
  expect(groups[0].references).toMatchObject({
    inbound: 1.9,
    sales: 1.6,
    stock: 30,
    rate: 1,
  });
  // Sand has only 1 project => references stay null
  expect(groups[1].references).toEqual({
    inbound: null,
    sales: null,
    stock: null,
    rate: null,
  });
});

it('separates recovery rates per metal product and excludes sand from metal recovery groups', () => {
  const a = project('a', 100, 5, 140),
    b = project('b', 300, 3, 200);
  const month = '2024-02';
  const catalog = new Map([
    [
      'cu',
      { id: 'cu', code: 'CU', name: 'Copper sand', unit: 't', active: true },
    ],
    [
      'fe',
      { id: 'fe', code: 'FE', name: 'Iron conc', unit: 't', active: true },
    ],
    ['sd', { id: 'sd', code: 'SD', name: 'Sand', unit: 't', active: true }],
  ]);
  const layout = {
    categories: ['Metals', 'Sand'],
    products: [
      { id: 'cu', category: 'Metals', visible: true },
      { id: 'fe', category: 'Metals', visible: true },
      { id: 'sd', category: 'Sand', visible: true },
    ],
    metrics: [],
  };
  const companies = [
    {
      id: 'a',
      code: 'A',
      name: 'Plant A',
      layout: null,
      version: 0,
      products: [
        {
          id: 'cu',
          type: 'metal',
          symbol: null,
          day: null,
          stock: null,
          series: [{ month, output: 1, processed: 100 }],
        },
        {
          id: 'fe',
          type: 'metal',
          symbol: null,
          day: null,
          stock: null,
          series: [{ month, output: 4, processed: 100 }],
        },
        {
          id: 'sd',
          type: 'sand',
          symbol: null,
          day: null,
          stock: null,
          series: [{ month, output: 60, processed: 100 }],
        },
      ],
    },
    {
      id: 'b',
      code: 'B',
      name: 'Plant B',
      layout: null,
      version: 0,
      products: [
        {
          id: 'cu',
          type: 'metal',
          symbol: null,
          day: null,
          stock: null,
          series: [{ month, output: 3, processed: 300 }],
        },
        {
          id: 'sd',
          type: 'sand',
          symbol: null,
          day: null,
          stock: null,
          series: [{ month, output: 180, processed: 300 }],
        },
      ],
    },
  ];
  const fakeSnapshot = {
    data: {
      access: { production: true, stock: false, sales: false, manage: false },
    },
    companies,
    layouts: new Map([
      ['a', layout],
      ['b', layout],
    ]),
    catalog,
    sale: () => undefined,
    quotes: new Map(),
    current: month,
  } as unknown as Snapshot;

  const groups = metalProductRates(fakeSnapshot, [a, b], [a, b], 'Metals');
  expect(groups.map((g) => g.id)).toEqual(['cu', 'fe']);
  // Copper sand: (1 + 3) / (100 + 300) * 100 = 1% reference across 2 projects
  expect(groups[0].rows.map((r) => [r.projectId, r.rate])).toEqual([
    ['a', 1],
    ['b', 1],
  ]);
  expect(groups[0].referenceRate).toBe(1);
  // Iron concentrate: only 1 project produces it => no duplicate reference line
  expect(groups[1].rows).toHaveLength(1);
  expect(groups[1].rows[0].rate).toBe(4);
  expect(groups[1].referenceRate).toBeNull();
});
