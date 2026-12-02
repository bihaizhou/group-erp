import { describe, expect, test } from 'vitest';
import {
  addMoney,
  calcDryTonsMilli,
  calcIncludedTaxCents,
  divideMoneyByTonsToCents,
  formatMoney,
  formatTons,
  moneyNumber,
  multiplyQtyPriceToCents,
  sumMoney,
  toCents,
  toMilliTons,
} from '../../server/providers/decimal.js';
import { SlidingWindowLimiter } from '../../server/providers/security-middleware.js';
import { periodOfDate } from '../../server/providers/finance-governance.js';
import {
  buildExcelCsv,
  parseCsvRecords,
} from '../../client/lib/data-exchange.js';

describe('enterprise decimal arithmetic (zero floating-point drift)', () => {
  test('adds 0.1 + 0.2 to exact 0.30 without IEEE-754 drift', () => {
    expect(formatMoney(addMoney('0.1', '0.2'))).toBe('0.30');
    expect(moneyNumber(addMoney(0.1, 0.2))).toBe(0.3);
    expect(formatMoney(sumMoney(['19.99', '0.01', '1000000.05', '0.05']))).toBe(
      '1000020.10',
    );
  });

  test('computes dry tonnage and slag settlement amount accurately', () => {
    // 30.000t net with 18.5% moisture -> 30 * 0.815 = 24.450t
    expect(formatTons(calcDryTonsMilli('30.000', '18.5'))).toBe('24.450');
    // 24.455t * 45.33 RMB/t = 1108.54515 -> half-up 1108.55
    expect(formatMoney(multiplyQtyPriceToCents('24.455', '45.33'))).toBe(
      '1108.55',
    );
  });

  test('computes tax-included VAT and unit-ton margin exactly', () => {
    // 11300.00 inclusive at 13% VAT -> tax = 1300.00 exact
    expect(formatMoney(calcIncludedTaxCents('11300.00', '13'))).toBe('1300.00');
    // 10000.00 / 300.000t = 33.3333... -> 33.33
    expect(
      formatMoney(
        divideMoneyByTonsToCents(toCents('10000.00'), toMilliTons('300.000')),
      ),
    ).toBe('33.33');
  });
});

describe('accounting period helper', () => {
  test('extracts YYYY-MM accounting period from ISO date', () => {
    expect(periodOfDate('2026-12-01')).toBe('2026-12');
    expect(periodOfDate('2026-02-28T10:00:00Z')).toBe('2026-02');
    expect(() => periodOfDate('bad-date')).toThrow();
  });
});

describe('sliding-window rate limiter', () => {
  test('blocks requests beyond threshold and recovers after window expires', () => {
    const limiter = new SlidingWindowLimiter();
    const rule = { windowMs: 10_000, max: 3, message: 'limited' };
    const t0 = 1_000_000;

    expect(limiter.check('ip:1', rule, t0).allowed).toBe(true);
    expect(limiter.check('ip:1', rule, t0 + 1000).allowed).toBe(true);
    expect(limiter.check('ip:1', rule, t0 + 2000).allowed).toBe(true);

    const blocked = limiter.check('ip:1', rule, t0 + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(7);

    // Different IP is isolated
    expect(limiter.check('ip:2', rule, t0 + 3000).allowed).toBe(true);

    // After window elapses, requests are allowed again
    expect(limiter.check('ip:1', rule, t0 + 10_001).allowed).toBe(true);
  });
});

describe('Excel CSV export & RFC-4180 bulk import parser', () => {
  test('adds UTF-8 BOM, neutralizes formula injection, and round-trips quoted cells', () => {
    const csv = buildExcelCsv(
      [
        {
          no: 'WB-001',
          source: '=HYPERLINK("http://evil")',
          amount: '-120.50',
          note: '含"引号",和逗号',
        },
      ],
      [
        { key: 'no', label: '磅单号' },
        { key: 'source', label: '来源' },
        { key: 'amount', label: '金额' },
        { key: 'note', label: '备注' },
      ],
    );
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    // Negative numbers remain numeric, not formula-prefixed
    expect(csv).toContain(',-120.50,');

    const parsed = parseCsvRecords(csv);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual(['磅单号', '来源', '金额', '备注']);
    expect(parsed[1]?.[0]).toBe('WB-001');
    expect(parsed[1]?.[2]).toBe('-120.50');
    expect(parsed[1]?.[3]).toBe('含"引号",和逗号');
  });
});
