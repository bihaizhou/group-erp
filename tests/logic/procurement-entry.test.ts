// @vitest-environment node
import {
  exceedsReceiptLimit,
  type SourceLine,
} from '../../client/pages/execution/model.js';
import { test, expect } from 'vitest';
import { matchSavedLines } from '../../client/pages/procurement/requests/match-lines.js';
import type { PurchaseRequest } from '../../client/pages/procurement/requests/model.js';
import {
  selectedPurchaseItems,
  syncPurchaseLine,
} from '../../client/pages/execution/purchase-entry.js';
const request = (revision: number, changed = false) =>
  ({
    id: 'pr1',
    status: 'draft',
    revision,
    lifecycleVersion: revision,
    lines: ['a', 'b', 'c', 'd'].map((id, i) => ({
      id,
      status: 'active',
      revision: 1,
      inputRevision: i === 3 && changed ? 2 : 1,
      identificationStatus: i === 1 ? 'identified' : 'unidentified',
      activeSourceLinkId: i === 2 ? 'existing' : null,
    })),
  }) as unknown as PurchaseRequest;
test('matching skips existing links and known items and refreshes the header between new lines', async () => {
  const sent: string[] = [];
  const result = await matchSavedLines(
    request(2),
    async (req, line) => {
      sent.push(req.revision + line.id);
    },
    async () => request(3),
  );
  expect(sent).toEqual(['2a', '3d']);
  expect(result).toEqual({ sent: 2, total: 2 });
});
test('unexpected extra source events stop a batch before the next handoff', async () => {
  const result = await matchSavedLines(
    request(2),
    async () => {},
    async () => request(4),
  );
  expect(result).toEqual({ sent: 1, total: 2 });
});
test('a concurrent line change stops matching without sending the new description', async () => {
  const result = await matchSavedLines(
    request(1),
    async () => {},
    async () => request(2, true),
  );
  expect(result).toEqual({ sent: 1, total: 2 });
});
test('merged import uses exact lines and still enforces the request and remaining quantity', () => {
  const items = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    requestId: i === 2 ? 'pr2' : 'pr1',
    skuId: 'sku' + id,
    baseUnitId: 'ea',
    remainingQuantity: i === 3 ? '0' : '1',
  }));
  expect(selectedPurchaseItems(items, ['pr1'], 'a,c,d')).toEqual([items[0]]);
  expect(selectedPurchaseItems(items, ['pr1'], '')).toEqual(items.slice(0, 2));
});
test('new sku clears stale allocations and price, changed packaging clears only price, one base allocation tracks quantity', () => {
  const old = {
    id: 'l1',
    quality: 'qualified' as const,
    notes: '',
    unitPrice: '50',
    selection: {
      kind: 'known' as const,
      skuId: 's',
      subjectId: 'c',
      unitId: 'ea',
      quantity: '10',
    },
    allocations: [
      {
        requestId: 'pr1',
        requestLineId: 'a',
        requestVersionId: 'v',
        baseQuantity: '10',
      },
    ],
  };
  const next = (change: Partial<typeof old.selection>) =>
    syncPurchaseLine(old, {
      ...old,
      selection: { ...old.selection, ...change },
    });
  expect(next({ skuId: 'new' })).toMatchObject({
    unitPrice: null,
    allocations: [],
  });
  expect(next({ unitId: 'box' })).toMatchObject({
    unitPrice: null,
    allocations: old.allocations,
  });
  expect(next({ quantity: '6' }).allocations?.[0].baseQuantity).toBe('6');
});

test('purchase receipt checks base, packages and actual measured quantities before saving', () => {
  const ordered = {
    unitId: 'piece',
    baseUnitId: 'piece',
    remainingQuantity: '4',
  } as SourceLine;
  const line = { id: 'line', notes: '', quantity: '4' };
  expect(exceedsReceiptLimit(line, ordered)).toBe(false);
  expect(exceedsReceiptLimit({ ...line, quantity: '4.000001' }, ordered)).toBe(
    true,
  );
  const pack = {
    ...ordered,
    unitId: 'box',
    numeratorSnapshot: '2',
    denominatorSnapshot: '1',
  };
  expect(exceedsReceiptLimit({ ...line, quantity: '2' }, pack)).toBe(false);
  expect(exceedsReceiptLimit(line, pack)).toBe(true);
  const scale = { ...pack, conversionMode: 'reference' as const };
  expect(exceedsReceiptLimit({ ...line, baseQuantity: '4' }, scale)).toBe(
    false,
  );
  expect(exceedsReceiptLimit({ ...line, baseQuantity: '4.001' }, scale)).toBe(
    true,
  );
});
