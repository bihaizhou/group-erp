import { expect, it } from 'vitest';
import {
  newTicket,
  nextTruck,
  ticketWeights,
  applyPlate,
} from '../../client/pages/production/weighbill-entry.js';
import {
  paymentIssue,
  paymentIdentity,
} from '../../client/pages/execution/payment-entry.js';

const base = { ...newTicket('2026-12-15'), warehouseId: 'yard' };
const known = {
  tareTons: '12.5',
  sourceName: '电厂甲',
  moisturePct: 20,
  settlementMode: 'purchase_cost' as const,
  warehouseId: 'old',
};
const yards = [{ id: 'yard' }, { id: 'old' }];

it('distinguishes a blank tare from an explicit zero on both save paths', () => {
  for (const tare of ['', ' ', 'x', '-1', '41.5', '46']) {
    expect(ticketWeights('41.5', tare).weightsValid).toBe(false);
  }
  expect(ticketWeights('41.5', '0').weightsValid).toBe(true);
  expect(ticketWeights('41.5', '11.5').weightsValid).toBe(true);
  expect(ticketWeights('Infinity', '1').weightsValid).toBe(false);
});

it('clears the last plate suggestion when a different truck is unknown', () => {
  const a = applyPlate(base, base, new Set(), 'A', known, yards);
  expect(a).toMatchObject({
    tareTons: '12.5',
    warehouseId: 'old',
    sourceName: '电厂甲',
  });
  expect(applyPlate(a, base, new Set(), 'B', undefined, yards)).toEqual({
    ...base,
    plateNo: 'B',
  });
  expect(
    applyPlate(base, base, new Set(), 'C', known, [yards[0]]).warehouseId,
  ).toBe('yard');
});

it('preserves manual measurements and source choices against late defaults', () => {
  const manual = {
    ...base,
    sourceName: '电厂乙',
    tareTons: '13',
    moisturePct: '10',
  };
  expect(
    applyPlate(
      manual,
      base,
      new Set(['sourceName', 'tareTons', 'warehouseId']),
      'B',
      known,
      yards,
    ),
  ).toEqual({ ...manual, plateNo: 'B' });
  const manualPrice = { ...base, unitPrice: '88' };
  expect(
    applyPlate(manualPrice, base, new Set(['unitPrice']), 'B', known, yards)
      .unitPrice,
  ).toBe('88');
});

it('keeps shared defaults only for a deliberate next truck', () => {
  const a = nextTruck({
    ...base,
    plateNo: 'A',
    sourceName: '乙',
    grossTons: '30',
    tareTons: '12',
    notes: '退车',
    unitPrice: '40',
    autoSettlement: false,
  });
  expect(a).toEqual({ ...base, sourceName: '乙' });
});

it('compares exact cents with the open line balance', () => {
  for (const amount of ['0.00', '1.005', 'NaN', '-1', '', '1e2']) {
    expect(paymentIssue(amount, '600')).toBe('invalidPayment');
  }
  expect(paymentIssue('600.00', '600')).toBeNull();
  expect(paymentIssue('600.01', '600')).toBe('excessPayment');
  expect(paymentIssue('999999999999999999.99', '999999999999999999.98')).toBe(
    'excessPayment',
  );
});

it('keeps a stable receipt identity only when the row and payment match', () => {
  const data = {
    amount: '100',
    paidAt: '2026-12-15',
    method: 'cash',
    reference: 'A',
    note: null,
  };
  const first = paymentIdentity('row', data);
  expect(paymentIdentity('row', { ...data, amount: '100.00' })).toEqual(first);
  expect(paymentIdentity('other', data)).not.toEqual(first);
  for (const changes of [
    { amount: '105' },
    { paidAt: '2026-12-16' },
    { method: 'bank' },
    { reference: 'B' },
    { note: 'X' },
  ]) {
    expect(paymentIdentity('row', { ...data, ...changes })).not.toEqual(first);
  }
});
