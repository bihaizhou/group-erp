import { it, expect } from 'vitest';
import { settlement, balances } from '../../server/providers/sales-deals.js';
import {
  forecastData,
  recentClose,
  type Deal,
} from '../../shared/sales-deals.js';
import {
  buildSourceInputLine,
  type SourceLine,
} from '../../client/pages/execution/model.js';
it('requires posted outbound quantities and all receipts both paid and invoiced', () => {
  const facts = { baseQuantity: '10', fulfilledQuantity: '9.85' },
    rows = [
      { id: 'first', amount: '100', invoiceReference: 'F1' },
      { id: 'last', amount: '200', invoiceReference: '' },
    ],
    payments = new Map([
      ['first', 10000n],
      ['last', 20000n],
    ]),
    scope = { cash: true, invoice: true };
  expect(settlement(facts, rows, payments, scope)).toMatchObject({
    shipped: 9.85,
    pending: 0.15,
    billed: 1,
    paid: 300,
    complete: false,
  });
  const full = { ...facts, closedQuantity: '0.15' };
  expect(settlement(full, rows, payments, scope).complete).toBe(false);
  rows[1].invoiceReference = 'F2';
  expect(settlement(full, rows, payments, scope).complete).toBe(true);
  expect(
    settlement(full, rows, payments, { ...scope, cash: false }),
  ).toMatchObject({ paid: null, complete: false });
  payments.set('last', 19999n);
  expect(settlement(full, rows, payments, scope).complete).toBe(false);
  expect(settlement(full, [], payments, scope).complete).toBe(false);
});
it('never substitutes order balance for a measured shipment or a reference weight', () => {
  const source = {
    id: 'id',
    quantity: '12',
    baseQuantity: '12',
    remainingQuantity: '12',
    materialSnapshot: { unitName: '吨', baseUnitName: '吨' },
  } as SourceLine;
  expect(buildSourceInputLine('salesShipment', source)?.quantity).toBe('');
  expect(
    buildSourceInputLine('salesShipment', {
      ...source,
      conversionMode: 'reference',
    })?.baseQuantity,
  ).toBe('');
  expect(buildSourceInputLine('purchaseReceipt', source)?.quantity).toBe('12');
});
it('uses end-of-business-day stock and never looks ahead to later trading days', () => {
  const date = '2026-12-20';
  expect(
    balances(
      [date],
      '17',
      [
        { createdAt: '2026-12-20T17:00:00Z', deltaQuantity: '-3' },
        { createdAt: '2026-12-20T10:00:00Z', deltaQuantity: '2' },
      ],
      'Asia/Shanghai',
    ).get(date),
  ).toBe(20);
  const daily = { '2026-12-18': 103, '2026-12-21': 199 };
  expect(recentClose(daily, date)?.price).toBe(103);
  expect(recentClose(daily, '2026-12-27')).toBeNull();
  expect(
    forecastData([{ date, price: 100, code: 'sensitive' } as Deal], daily, date)
      .history,
  ).toEqual([{ date, sale: 100, futures: 103, tradingDate: '2026-12-18' }]);
});
