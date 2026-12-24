// @vitest-environment node
import { expect, test } from 'vitest';
import {
  businessDate,
  businessHour,
  businessShiftContext,
} from '../../server/providers/business-date.js';

test('uses the configured company calendar at UTC and local midnight boundaries', () => {
  const instant = new Date('2026-10-16T17:30:00Z');
  expect(businessDate('Asia/Shanghai', instant)).toBe('2026-10-17');
  expect(businessDate('America/Phoenix', instant)).toBe('2026-10-16');
  expect(businessDate('Asia/Shanghai', new Date('2026-10-16T15:59:59Z'))).toBe(
    '2026-10-16',
  );
  expect(businessDate('Asia/Shanghai', new Date('2026-10-16T16:00:00Z'))).toBe(
    '2026-10-17',
  );
  expect(() => businessDate('Invalid/Zone', instant)).toThrow();
});

test('reuses civil time formatting across zones, DST and shift boundaries', () => {
  const before = new Date('2026-03-08T06:59:59Z');
  const after = new Date('2026-03-08T07:00:00Z');
  expect(businessHour('America/New_York', before)).toBe(1);
  expect(businessHour('Asia/Shanghai', before)).toBe(14);
  expect(businessHour('America/New_York', after)).toBe(3);
  expect(() => businessHour('Invalid/Zone', after)).toThrow();
  expect(
    businessShiftContext('Asia/Shanghai', new Date('2026-03-08T16:00:00Z')),
  ).toEqual({ reportDate: '2026-03-08', shift: 'night' });
  expect(
    businessShiftContext('Asia/Shanghai', new Date('2026-03-09T00:00:00Z')),
  ).toEqual({ reportDate: '2026-03-09', shift: 'day' });
});
