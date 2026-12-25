// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { test, expect } from 'vitest';
import { syncShiftReportConsumeOutbounds as sync } from '../../server/providers/production-stock-sync.js';

function setup() {
  const subjectId = randomUUID(),
    unitId = randomUUID(),
    reportId = randomUUID(),
    warehouseId = randomUUID(),
    baseUnitId = randomUUID();
  const report = {
    id: reportId,
    subjectId,
    unitId,
    status: 'confirmed',
    reportDate: '2026-12-18',
    version: 1,
  };
  const rows = Array.from({ length: 200 }, (_, i) => ({
    id: randomUUID(),
    skuId: randomUUID(),
    quantity: '1',
    role: i === 0 ? 'product' : 'feedstock',
    stockDocumentId: '',
  }));
  const docs: { id: string; status: string; requestKey: string; n: number }[] =
    [];
  const skus = new Map(
    rows.map((r) => [
      r.skuId,
      { baseUnitId, managementMode: 'stock', status: 'active' },
    ]),
  );
  const database = {
    repository: (name: string) => ({
      findOne: async ({ filter: { id } }: { filter: { id: string } }) => {
        switch (name) {
          case 'prdShiftReports':
            return report;
          case 'orgUnits':
            return { name: '一车间' };
          case 'materialSkus':
            return skus.get(id);
          case 'stockDocuments':
            return docs.find((d) => d.id === id);
          default:
            throw Error(name);
        }
      },
      findMany: async ({
        limit,
        filter,
      }: {
        limit: number;
        filter: { status?: string };
      }) => {
        if (name === 'prdShiftReportMaterials') return rows.slice(0, limit);
        if (name === 'prdUnitMaterials') {
          expect(filter.status).toBe('active');
          return rows.slice(0, limit).map((row) => ({
            skuId: row.skuId,
            defaultWarehouseId: warehouseId,
          }));
        }
        if (name === 'warehouses')
          return [{ id: warehouseId }, { id: randomUUID() }];
        throw Error(name);
      },
      updateOne: async ({
        filter,
        values,
      }: {
        filter: { id: string };
        values: { stockDocumentId: string };
      }) => {
        const row = rows.find((r) => r.id === filter.id)!;
        row.stockDocumentId = values.stockDocumentId;
      },
    }),
  };
  const warehouse = {
    save: async (
      _id: unknown,
      input: {
        requestKey: string;
        content: { lines: unknown[]; warehouseId: string };
      },
    ) => {
      expect(input.content.warehouseId).toBe(warehouseId);
      const doc = {
        id: randomUUID(),
        status: 'draft',
        requestKey: input.requestKey,
        n: input.content.lines.length,
      };
      docs.push(doc);
      return doc;
    },
  };
  const run = () =>
    sync({
      database: database as never,
      warehouse: warehouse as never,
      actor: { id: randomUUID() } as never,
      reportId,
      explicitAccess: {} as never,
    });
  return { rows, skus, docs, run };
}
test('200 shift rows generate two batches for the 199 consumed rows and repeated sync preserves the links', async () => {
  const { rows, run, docs } = setup();
  expect((await run()).documentIds).toHaveLength(2);
  expect(docs.map((d) => d.n)).toEqual([100, 99]);
  expect(new Set(docs.map((d) => d.requestKey)).size).toBe(2);
  expect(rows.filter((r) => r.stockDocumentId)).toHaveLength(199);
  expect((await run()).documentIds).toHaveLength(2);
  expect(docs).toHaveLength(2);
});
test('an inactive stock material late in the shift stops the entire issue before any batch is saved', async () => {
  const { rows, skus, docs, run } = setup();
  skus.get(rows[199].skuId)!.status = 'disabled';
  await expect(run()).rejects.toThrow();
  expect(docs).toHaveLength(0);
});
