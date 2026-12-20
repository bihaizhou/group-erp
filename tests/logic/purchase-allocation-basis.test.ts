import { expect, test } from 'vitest';
import { purchaseAllocationBasis } from '../../server/providers/purchase-allocation-basis.js';
import {
  stockMicros,
  stockQuantity,
} from '../../server/providers/inventory-quantity.js';

test('closed purchase shares use the remaining commitment in the same base unit', () => {
  const basis = purchaseAllocationBasis([
    { orderLineId: 'part', baseQuantity: '3' },
    { orderLineId: 'part', baseQuantity: '1' },
    { orderLineId: 'flotation', baseQuantity: '0.15' },
  ]);
  const base = basis({ id: 'part', baseQuantity: '10', closedQuantity: '6' });
  expect(base).toBe(stockMicros('4'));
  expect(stockQuantity((stockMicros('4') * stockMicros('3')) / base)).toBe('3');
  expect(stockQuantity((stockMicros('4') * stockMicros('1')) / base)).toBe('1');
  expect(
    basis({ id: 'flotation', baseQuantity: '1', closedQuantity: '0.4' }),
  ).toBe(stockMicros('0.6'));
  expect(
    basis({ id: 'unrelated', baseQuantity: '5', closedQuantity: '5' }),
  ).toBe(0n);
  expect(basis({ id: 'part', baseQuantity: '10', closedQuantity: '0' })).toBe(
    stockMicros('10'),
  );
});

test('closing a replacement does not dilute or inflate the original commitments', () => {
  const basis = purchaseAllocationBasis([
    { orderLineId: 'A', baseQuantity: '3' },
    { orderLineId: 'A', baseQuantity: '1' },
  ]);
  // 4 received, 1 returned for replacement, 6 outstanding and 1 replacement closed.
  const base = basis({ id: 'A', baseQuantity: '10', closedQuantity: '7' });
  expect(base).toBe(stockMicros('4'));
  expect(stockQuantity((stockMicros('3') * stockMicros('3')) / base)).toBe(
    '2.25',
  );
  // Replacing a return after closing the original six leaves demand unchanged.
  expect(
    basis({
      id: 'A',
      baseQuantity: '10',
      closedQuantity: '6',
      replacementQuantity: '1',
    }),
  ).toBe(stockMicros('4'));
});
