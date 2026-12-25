import { expect, it } from 'vitest';
import {
  countSubmissionErrors,
  warehouseLabel,
  type InputLine,
  type StoredLine,
} from '../../client/pages/execution/model.js';

it('separates count drafts from submission errors and keeps zero as an actual quantity', () => {
  const line = (quantity: string | null, reason = '') =>
    ({ id: 'a', actualQuantity: quantity, reason }) as InputLine;
  const stored = [{ id: 'a', baselineQuantity: '0.000001' }] as StoredLine[];
  expect(countSubmissionErrors([line(null)], stored)).toEqual({
    'line-a-quantity': 'countIncomplete',
  });
  expect(countSubmissionErrors([line('0')], stored)).toEqual({
    'line-a-reason': 'countReasonRequired',
  });
  expect(countSubmissionErrors([line('0', '差异已复核')], stored)).toEqual({});
  expect(countSubmissionErrors([line('0.000001')], stored)).toEqual({});
  expect(countSubmissionErrors([line('0')], [])).toEqual({});
});

it('distinguishes warehouse names by business code without exposing internal identifiers', () => {
  expect(warehouseLabel({ id: 'private', name: '中转仓', code: 'WH1' })).toBe(
    '中转仓 · WH1',
  );
  expect(warehouseLabel({ id: 'private', name: '中转仓' })).toBe('中转仓');
  expect(warehouseLabel({ id: 'private' })).toBe('—');
});
