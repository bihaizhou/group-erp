import { it, expect } from 'vitest';
import {
  quoteAmount,
  offerDescription,
  isAutomaticOffer,
  salesQuote,
  customerPrice,
  changedSalesProduct,
  salesPriceKey,
} from '../../client/pages/execution/sales-entry.js';
import {
  exceedsReceiptLimit,
  type InputLine,
  type Draft,
  type SourceLine,
} from '../../client/pages/execution/model.js';
import type { Board } from '../../client/pages/execution/use-market.js';
it('recalculates generated text when reusing a listing and preserves manual descriptions', () => {
  expect(isAutomaticOffer('测试金属 · 4吨 · 元/吨')).toBe(true);
  expect(isAutomaticOffer('测试金属 · 4吨 · 元/吨，整车提货')).toBe(false);
  expect(isAutomaticOffer('Recycled aluminium')).toBe(false);
  expect(offerDescription('测试金属', '吨', '3')).toBe(
    '测试金属 · 3吨 · 元/吨',
  );
});
it('rounds the quote once, including a decimal half-cent', () => {
  expect(quoteAmount('12', '1280.50', 'zh-CN')).toBe('15,366.00');
  expect(quoteAmount('0.1', '10.05', 'zh-CN')).toBe('1.01');
});
it('turns only a visible final unlinked sale in the same unit into an order', () => {
  const lot = {
    id: 'lot',
    skuId: 'metal',
    warehouseId: 'w',
    state: 'closed',
    goodsId: '22',
    unit: '吨',
    snapshot: { status: '2', price: '123.45' },
  };
  const board = {
    visible: true,
    lots: [lot],
    warehouses: [
      {
        id: 'w',
        products: [
          { id: 'metal', active: true, unit: '吨', baseUnitId: 'ton' },
        ],
      },
    ],
  } as unknown as Board;
  expect(salesQuote(board, 'lot')).toEqual({
    lot,
    unitId: 'ton',
    price: '123.45',
  });
  for (const fields of [
    { state: 'open' },
    { unit: '千克' },
    { order: { id: 'order' } },
    { snapshot: { status: '1', price: '50' } },
  ])
    expect(
      salesQuote(
        { ...board, lots: [{ ...board.lots[0], ...fields }] } as Board,
        'lot',
      ),
    ).toBeUndefined();
  expect(salesQuote({ ...board, visible: false }, 'lot')).toBeUndefined();
});
it('keeps the price for a quantity change, invalidates it on customer, currency, date, SKU and unit changes, and skips signed deals', () => {
  const row = {
    id: 'l',
    selection: { skuId: 's', unitId: 'ton', quantity: '2' },
  } as InputLine;
  const draft = {
    subjectId: 'a',
    partnerId: 'b',
    occurredOn: '2026-12-25',
    currency: 'CNY',
    lines: [row],
  } as Draft;
  const price = { currency: 'CNY', unitPrice: '83.20' };
  expect(customerPrice(row, 'CNY', price)).toBe('83.20');
  expect(customerPrice(row, 'USD', price)).toBeNull();
  for (const fields of [
    { partnerId: 'c' },
    { subjectId: 'd' },
    { currency: 'USD' },
    { occurredOn: '2026-12-26' },
  ])
    expect(salesPriceKey({ ...draft, ...fields })).not.toEqual(
      salesPriceKey(draft),
    );
  for (const change of [
    { skuId: 's2' },
    { unitId: 'box' },
    { unitRuleId: 'pack' },
  ]) {
    const next = {
      ...row,
      selection: { ...row.selection, ...change },
    } as InputLine;
    expect(changedSalesProduct(row, next)).toBe(true);
    expect(salesPriceKey({ ...draft, lines: [next] })).not.toEqual(
      salesPriceKey(draft),
    );
    if (change.unitRuleId) expect(customerPrice(next, 'CNY', price)).toBeNull();
  }
  expect(salesPriceKey({ ...draft, sourceRef: 'erp-sale-1' })).toBe('');
  expect(
    salesPriceKey({
      ...draft,
      lines: [
        { ...row, selection: { ...row.selection, quantity: '3' } } as InputLine,
      ],
    }),
  ).toEqual(salesPriceKey(draft));
});
it('checks remaining base quantity for packed and weighed deliveries before creating a document', () => {
  const source = {
    remainingQuantity: '7',
    unitId: 'box',
    baseUnitId: 'ton',
    numeratorSnapshot: '7',
    denominatorSnapshot: '2',
  } as SourceLine;
  expect(exceedsReceiptLimit({ quantity: '2' } as InputLine, source)).toBe(
    false,
  );
  expect(
    exceedsReceiptLimit({ quantity: '2.000001' } as InputLine, source),
  ).toBe(true);
  expect(
    exceedsReceiptLimit({ quantity: '1', baseQuantity: '7.1' } as InputLine, {
      ...source,
      conversionMode: 'reference',
    }),
  ).toBe(true);
});
