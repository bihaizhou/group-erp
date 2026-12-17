import { expect, it } from 'vitest';
import { parseScaled } from '../../server/providers/decimal.js';
import {
  netPayables,
  purchaseReturnBody,
  returnValue,
} from '../../server/providers/purchase-return-service.js';

it('retains fractional cents across split returns in a converted stock unit', () => {
  const units = (text: string) => parseScaled(text, 6);
  // One box of three at one yuan must recover exactly one yuan in aggregate.
  const cumulative = (n: string) =>
    returnValue(units('1'), units('3'), units('1'), units(n));
  expect([
    cumulative('1'),
    cumulative('2') - cumulative('1'),
    cumulative('3') - cumulative('2'),
  ]).toEqual([33n, 34n, 33n]);
  expect(
    returnValue(units('1'), units('1'), units('5000'), units('0.000001')),
  ).toBe(1n);
});

it('keeps gross AP and original payment evidence immutable when applying credits', () => {
  const source = Object.freeze({
    id: 'source',
    amount: '12000.00',
    paidAmount: '12000.00',
    status: 'paid',
  });
  const target = Object.freeze({
    id: 'target',
    amount: '2000.00',
    paidAmount: '1300.00',
    status: 'partial',
  });
  const result = netPayables(
    [source, target],
    [
      {
        payableId: 'source',
        method: 'refund',
        targetId: null,
        amount: '500.00',
      },
      {
        payableId: 'source',
        method: 'offset',
        targetId: 'target',
        amount: '700.00',
      },
    ],
  );
  expect(result[0]).toMatchObject(source);
  expect(result[1]).toMatchObject({
    amount: '1300.00',
    paidAmount: '1300.00',
    grossAmount: '2000.00',
    returnCredit: '700.00',
    status: 'paid',
  });
  expect(target.amount).toBe('2000.00');
});

it('requires a target only for cross-payable offsets and rejects invalid evidence or money', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const body = {
    subjectId: id,
    payableId: id,
    returnId: id,
    businessDate: '2026-12-15',
    method: 'refund',
    evidence: 'SIM-2026',
    amount: '1200.00',
  };
  expect(purchaseReturnBody.safeParse(body).success).toBe(true);
  for (const patch of [
    { targetId: id },
    { method: 'offset' },
    { method: 'reduce', targetId: id },
    { amount: '-10' },
    { amount: '1e3' },
    { amount: '0.00' },
    { amount: '1.001' },
    { evidence: '  ' },
    { evidence: '---' },
    { supplier: 'untrusted' },
  ])
    expect(purchaseReturnBody.safeParse({ ...body, ...patch }).success).toBe(
      false,
    );
});
