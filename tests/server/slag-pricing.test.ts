// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { executionFixture } from '../helpers/execution.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});

import {
  jointCostWeights,
  voucherMonthEnd,
} from '../../server/providers/cost-voucher-service.js';

test('pending intake blocks close until exactly one settlement, zero contract is intentional', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const subjectId = f.a.id,
    period = '2026-12';
  const post = (path: string, body = {}) =>
    f.admin.fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: JSON.stringify(body),
    });
  const sourceName = 'Demo utility',
    settlementMode = 'disposal_fee';
  const record = async (businessDate: string) => {
    const res = await post('/slag/weighbills', {
      subjectId,
      sourceName,
      settlementMode,
      plateNo: 'A12345',
      grossTons: 42,
      tareTons: 12,
      businessDate,
    });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    return body.data;
  };
  const first = await record('2026-12-15');
  expect(first.pricingState).toBe('pending');
  const route = '/slag/weighbills/' + first.id + '/reprice';
  expect((await post(route)).status).toBe(409);
  for (const path of ['/finance/periods/close', '/finance/vouchers/generate'])
    expect((await post(path, { subjectId, period })).status, path).toBe(409);
  const contract = async (
    unitPrice: number,
    effectiveFrom: string,
    effectiveTo: string,
  ) => {
    const res = await post('/slag/source-prices', {
      subjectId,
      sourceName,
      settlementMode,
      unitPrice,
      effectiveFrom,
      effectiveTo,
    });
    expect(res.ok, await res.text()).toBe(true);
  };
  await contract(45, '2026-12-01', '2026-12-15');
  const res = await post(route);
  expect((await res.json()).data).toMatchObject({
    pricingState: 'priced',
    amount: '1350.00',
  });
  expect((await post(route)).status).toBe(409);
  expect(
    await database
      .repository('finPayables')
      .count({ filter: { subjectId, sourceId: first.id } }),
  ).toBe(1);
  await contract(0, '2026-12-16', '2026-12-17');
  expect(await record('2026-12-17')).toMatchObject({
    pricingState: 'priced',
    amount: '0.00',
  });
  expect((await record('2026-12-18')).pricingState).toBe('pending');
  expect(
    ['2024-02', '2025-02', '2026-04', '2026-12'].map(voucherMonthEnd),
  ).toEqual(['2024-02-29', '2025-02-28', '2026-04-30', '2026-12-31']);
  const a = { sku: 'a', quantity: 3n, unit: 't', price: '1.25' },
    b = { sku: 'b', quantity: 2n, unit: 't' };
  expect(jointCostWeights([a, b])).toEqual({
    missing: ['b'],
    weights: [3n, 2n],
  });
  expect(jointCostWeights([b, b]).weights).toEqual([2n, 2n]);
  expect(jointCostWeights([a, { ...b, price: '2' }]).weights).toEqual([
    375n,
    400n,
  ]);
  expect(() => jointCostWeights([a, { ...b, unit: 'kg' }])).toThrow();
});
