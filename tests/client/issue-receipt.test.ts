import { expect, test } from 'vitest';
import { pendingReceipts } from '../../client/pages/requisitions/requests/receipt.js';

test('receipts exclude returns and past receipts, including fractional batches', () => {
  const first = {
      issuedQuantity: '1.2',
      returnedQuantity: '0.1',
      receivedQuantity: '1',
    },
    second = {
      issuedQuantity: '999999999999999999.000001',
      receivedQuantity: '999999999999999999',
    };
  expect(
    pendingReceipts([
      first,
      { issuedQuantity: '2', receivedQuantity: '2' },
      { issuedQuantity: '2', returnedQuantity: '1', receivedQuantity: '2' },
      {},
      second,
    ]),
  ).toEqual([
    { line: first, quantity: '0.1' },
    { line: second, quantity: '0.000001' },
  ]);
});
