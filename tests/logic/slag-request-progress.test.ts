import { describe, expect, it } from 'vitest';
import {
  hasOpenPurchaseLine,
  type PurchaseProgress,
} from '../../client/pages/procurement/requests/model.js';

const row = {
  id: 'request',
  status: 'approved' as const,
  lines: [
    { id: 'part', status: 'active' },
    { id: 'chemical', status: 'active' },
    { id: 'retired', status: 'cancelled' },
  ],
};
const progress: PurchaseProgress = {
  requestId: row.id,
  lines: [
    {
      lineId: 'part',
      baseQuantity: '10',
      orderedBaseQuantity: '10',
      receivedBaseQuantity: '0',
    },
    {
      lineId: 'chemical',
      baseQuantity: '1',
      orderedBaseQuantity: '1',
      receivedBaseQuantity: '1',
    },
    {
      lineId: 'retired',
      baseQuantity: '4',
      orderedBaseQuantity: '0',
      receivedBaseQuantity: '0',
    },
  ],
  totals: {
    baseQuantity: '15',
    orderedBaseQuantity: '11',
    receivedBaseQuantity: '1',
  },
};
describe('purchase order shortcut on a demand detail', () => {
  it('ignores cancelled lines and does not order the same unreceived items again', () => {
    expect(hasOpenPurchaseLine(row, progress)).toBe(false);
    expect(hasOpenPurchaseLine(row)).toBe(false);
  });
  const partial = {
    ...progress,
    lines: progress.lines.map((line) =>
      line.lineId === 'chemical'
        ? { ...line, orderedBaseQuantity: '0.999999' }
        : line,
    ),
  };
  it('offers the remaining amount only on the matching approved document', () => {
    expect(hasOpenPurchaseLine(row, partial)).toBe(true);
    expect(hasOpenPurchaseLine({ ...row, id: 'other' }, partial)).toBe(false);
  });
  for (const status of ['cancelled', 'draft', 'pending'] as const) {
    it(`does not offer a shortcut for ${status} requests`, () => {
      expect(hasOpenPurchaseLine({ ...row, status }, partial)).toBe(false);
    });
  }
});
