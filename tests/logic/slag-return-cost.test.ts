import type { DatabaseManager } from '@nocobase/db';
import { expect, it } from 'vitest';
import {
  assertVoucherBalanced,
  carryoverDraft,
  computeMovingWeightedCostReport,
} from '../../server/providers/cost-voucher-service.js';

type Entry = [
  id: string,
  kind: string,
  day: string,
  quantity: string,
  originalLineId?: string,
  unitPrice?: string,
];

function report(entries: Entry[], period = '2026-12') {
  const rows: Record<string, unknown[]> = {
    stockDocuments: entries.map(([id, kind, occurredOn]) => ({
      id,
      kind,
      occurredOn,
      status: 'posted',
    })),
    stockDocumentLines: entries.map(
      ([id, , , quantity, originalLineId, unitPrice]) => ({
        id,
        documentId: id,
        skuId: 'liner',
        originalLineId,
        originalDocumentId: originalLineId,
        quantity,
        unitPrice,
      }),
    ),
  };
  const db = {
    repository(name: string) {
      return { findMany: async () => rows[name] ?? [] };
    },
  } as unknown as DatabaseManager;
  return computeMovingWeightedCostReport(db, 'sh', period);
}

const day = '2026-12-15';
const receipt: Entry = [
  'in',
  'purchaseReceipt',
  '2026-12-01',
  '10',
  undefined,
  '1200',
];

it('uses the cost of the actual issue when a same-day return appears before its source', async () => {
  const result = await report([
    receipt,
    ['ret', 'issueReturn', day, '1', 'out', '999'],
    ['out', 'issue', day, '2'],
  ]);
  expect(result.totals.periodIssueCost).toBe(1200);
  expect(result.totals.periodOutboundCost).toBe(1200);
  expect(result.items[0]).toMatchObject({ endingQty: 9, endingValue: 10800 });
  const draft = carryoverDraft('2026-12', result.totals)!;
  expect(assertVoucherBalanced(draft).totalDebitCents).toBe(120000n);
});

it('restores shipment cost across periods without using the new purchase price', async () => {
  const entries: Entry[] = [
    receipt,
    ['ship', 'salesShipment', day, '3'],
    ['in2', 'purchaseReceipt', '2027-01-01', '2', undefined, '2000'],
    ['ret', 'salesReturn', '2027-01-02', '0.1', 'ship'],
  ];
  expect((await report(entries)).totals.periodSalesCost).toBe(3600);
  const january = await report(entries, '2027-01');
  expect(january.totals.periodSalesCost).toBe(-120);
  expect(january.items[0].endingValue).toBe(12520);
  const draft = carryoverDraft('2027-01', january.totals)!;
  expect(assertVoucherBalanced(draft).totalCreditCents).toBe(12000n);
  expect(
    draft.lines.find((line) => line.accountCode === '6401')?.creditCents,
  ).toBe(12000n);
});

it('keeps every cent on a split return, including after one return is reversed', async () => {
  const entries: Entry[] = [
    ['in', 'purchaseReceipt', day, '3', undefined, '0.333333'],
    ['ship', 'salesShipment', day, '3'],
    ['a', 'salesReturn', day, '1', 'ship'],
    ['b', 'salesReturn', '2026-12-16', '1', 'ship'],
    ['r', 'reversal', '2026-12-17', '1', 'a'],
    ['c', 'salesReturn', '2026-12-18', '2', 'ship'],
  ];
  const result = await report(entries);
  expect(result.totals.periodSalesCost).toBe(0);
  expect(result.items[0]).toMatchObject({ endingQty: 3, endingValue: 1 });
  expect(carryoverDraft('2026-12', result.totals)).toBeNull();
});

it('stops a missing or over-returned line from silently diluting the moving average', async () => {
  for (const original of ['missing', 'out']) {
    await expect(
      report([
        receipt,
        ['out', 'issue', day, '1'],
        ['ret', 'issueReturn', day, '2', original],
      ]),
    ).rejects.toMatchObject({ reason: 'INVALID_COST_RETURN' });
  }
});

it('counts posted purchase returns by document and reporting period', async () => {
  const entries: Entry[] = [receipt, ['pr', 'purchaseReturn', day, '1', 'in']];
  const result = await report(entries);
  expect(result.purchaseReturnCount).toBe(1);
  expect(result.totals.periodPurchaseReturnCost).toBe(1200);
  expect(result.items[0].endingValue).toBe(10800);
  expect(carryoverDraft('2026-12', result.totals)).toBeNull();
  const withIssue = await report([...entries, ['use', 'issue', day, '1']]);
  const draft = carryoverDraft('2026-12', withIssue.totals)!;
  expect(assertVoucherBalanced(draft).totalDebitCents).toBe(120000n);
  expect(draft.lines.map((l) => l.accountCode)).toEqual(['6602', '1403.02']);
  expect((await report(entries, '2027-01')).purchaseReturnCount).toBe(0);
  const reversal = await report(
    [
      ...entries,
      ['in2', 'purchaseReceipt', '2027-01-01', '1', undefined, '2000'],
      ['reversed', 'reversal', '2027-01-02', '1', 'pr', '9999'],
    ],
    '2027-01',
  );
  expect(reversal.totals.periodPurchaseReturnCost).toBe(-1200);
  expect(reversal.items[0].endingValue).toBe(14000);
  expect(carryoverDraft('2027-01', reversal.totals)).toBeNull();
  const sameDayReversal = await report([
    ...entries,
    ['reversed-same-day', 'reversal', day, '1', 'pr'],
  ]);
  expect(sameDayReversal.purchaseReturnCount).toBe(0);
});

it('handles same-day return, reversal, and replacement return regardless of row order', async () => {
  const result = await report([
    receipt,
    ['ship', 'salesShipment', day, '10'],
    ['r2', 'salesReturn', day, '10', 'ship'],
    ['r1', 'salesReturn', day, '10', 'ship'],
    ['v1', 'reversal', day, '10', 'r1'],
  ]);
  expect(result.totals.periodSalesCost).toBe(0);
  expect(result.items[0]).toMatchObject({ endingQty: 10, endingValue: 12000 });
});

it('tracks 6-decimal split returns without false over-return errors', async () => {
  const result = await report([
    receipt,
    ['ship', 'salesShipment', day, '1.0000'],
    ['r1', 'salesReturn', day, '0.3335', 'ship'],
    ['r2', 'salesReturn', day, '0.3335', 'ship'],
    ['r3', 'salesReturn', day, '0.3330', 'ship'],
  ]);
  expect(result.totals.periodSalesCost).toBe(0);
  expect(result.items[0].endingValue).toBe(12000);
});
