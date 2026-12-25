// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { DEFAULT_ADMIN_CREDENTIALS } from '@nocobase/app-plugin-authentication/testing';
import { databaseManagerToken } from '@nocobase/db';
import { createStandaloneServer } from '../../server/standalone.js';
import seed from '../../database/main/seeds/202612240001_production_shift_sample.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost', sampleData: true },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});

test('demo shift is a historical draft and re-running the seed preserves operator edits', async ({
  testApp,
}) => {
  const db = testApp.application.container.resolve(databaseManagerToken);
  const reports = db.repository('prdShiftReports');
  const drafts = () =>
    reports.findMany({
      filter: (f) =>
        f.and([
          f.date('reportDate').on('2026-12-18'),
          f.string('shift').eq('day'),
        ]),
      limit: 10,
    });
  const original = await drafts();
  expect(original).toHaveLength(1);
  expect(original[0]).toMatchObject({
    status: 'draft',
    runtimeMinutes: 690,
    downtimeMinutes: 30,
  });
  const id = String(original[0]!.id),
    unitId = String(original[0]!.unitId);
  await reports.updateOne({
    filter: { id },
    values: { notes: 'operator correction' },
  });
  await db.transaction((c) =>
    seed.run({ repository: (table) => c.repository(table) }),
  );
  expect(await drafts()).toMatchObject([
    { id, notes: 'operator correction', status: 'draft' },
  ]);
  const lines = await db
    .repository('prdShiftReportMaterials')
    .findMany({ filter: { reportId: id }, limit: 10 });
  expect(lines.map((l) => Number(l.quantity)).sort((a, b) => a - b)).toEqual([
    0.16, 1.25, 7, 112.25, 120.5,
  ]);
  expect(lines.every((l) => !l.stockDocumentId)).toBe(true);
  const stores = new Set();
  for (const [code, name, output, quantity] of [
    ['FE01', '回收铁', 7, 40],
    ['AL01', '回收铝', 1.25, 6.5],
    ['SAND01', '再生砂', 112.25, 120],
  ] as const) {
    const sku = await db
      .repository('materialSkus')
      .findOne({ filter: { code } });
    expect(sku?.name).toBe(name);
    const skuId = String(sku!.id);
    expect(Number(lines.find((l) => l.skuId === skuId)?.quantity)).toBe(output);
    const mapping = await db
      .repository('prdUnitMaterials')
      .findOne({ filter: { unitId, skuId } });
    const warehouseId = String(mapping?.defaultWarehouseId);
    stores.add(warehouseId);
    const balance = await db.repository('stockBalances').findOne({
      filter: { subjectId: String(original[0]!.subjectId), warehouseId, skuId },
    });
    expect(Number(balance?.quantity)).toBe(quantity);
  }
  expect(stores.size).toBe(3);
  const roster = await db.repository('prdAttendanceRecords').findMany({
    filter: (f) =>
      f.and([
        f.string('unitId').eq(unitId),
        f.date('workDate').on('2026-12-18'),
        f.string('shift').eq('day'),
      ]),
    limit: 10,
  });
  expect(roster.map((r) => r.status).sort()).toEqual([
    'leave',
    'present',
    'present',
    'present',
  ]);
  expect(
    await db.repository('prdDowntimeEvents').findMany({
      filter: { unitId, eventNo: 'DEMO-DT-20261218-01' },
      limit: 2,
    }),
  ).toMatchObject([{ durationMinutes: 30 }]);
});
