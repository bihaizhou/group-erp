import { quantityDifference } from '../../execution/model.js';
import type { StoredLine } from './model.js';

/** The warehouse tracks issued, returned and received quantities in base units. */
export function pendingReceipts<
  T extends Pick<
    StoredLine,
    'issuedQuantity' | 'returnedQuantity' | 'receivedQuantity'
  >,
>(lines: T[]) {
  return lines.flatMap((line) => {
    const net = quantityDifference(
        line.issuedQuantity,
        line.returnedQuantity ?? '0',
      ),
      quantity = quantityDifference(net, line.receivedQuantity ?? '0');
    return quantity && !quantity.startsWith('-') && quantity !== '0'
      ? [{ line, quantity }]
      : [];
  });
}
