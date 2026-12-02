import { describe, expect, test } from 'vitest';
import {
  assertVoucherBalanced,
  formatVouchersForExternalErp,
  runMovingWeightedAverage,
} from '../../server/providers/cost-voucher-service.js';
import { formatMoney, formatTons, toCents, toMilliTons } from '../../server/providers/decimal.js';
import {
  buildImWebhookPayload,
  dispatchImNotification,
  signDingTalkUrl,
} from '../../server/providers/im-webhook.js';

describe('Phase 2: Moving Weighted Average inventory costing', () => {
  test('computes exact moving weighted average cost across multiple receipts and issues with zero residue', () => {
    const sku = 'sku-iron-scrap';
    const result = runMovingWeightedAverage([
      // 10t @ 100 = 1000
      {
        skuId: sku,
        occurredOn: '2026-12-01',
        direction: 'in',
        quantityMilli: toMilliTons('10'),
        inboundCostCents: toCents('1000.00'),
      },
      // 20t @ 130 = 2600 -> 30t total, 3600 total -> avg 120.00/t
      {
        skuId: sku,
        occurredOn: '2026-12-02',
        direction: 'in',
        quantityMilli: toMilliTons('20'),
        inboundCostCents: toCents('2600.00'),
      },
      // Issue 15t @ 120.00 = 1800.00 -> 15t left, 1800.00 left
      {
        skuId: sku,
        occurredOn: '2026-12-03',
        direction: 'out',
        quantityMilli: toMilliTons('15'),
      },
      // Receipt 15t @ 140 = 2100.00 -> 30t total, 3900.00 total -> avg 130.00/t
      {
        skuId: sku,
        occurredOn: '2026-12-04',
        direction: 'in',
        quantityMilli: toMilliTons('15'),
        inboundCostCents: toCents('2100.00'),
      },
      // Issue 10t @ 130.00 = 1300.00 -> 20t left, 2600.00 left
      {
        skuId: sku,
        occurredOn: '2026-12-05',
        direction: 'out',
        quantityMilli: toMilliTons('10'),
      },
    ]);

    const s = result.get(sku)!;
    expect(formatTons(s.inboundQtyMilli)).toBe('45.000');
    expect(formatMoney(s.inboundCostCents)).toBe('5700.00');
    expect(formatTons(s.outboundQtyMilli)).toBe('25.000');
    expect(formatMoney(s.outboundCostCents)).toBe('3100.00');
    expect(formatTons(s.endingQtyMilli)).toBe('20.000');
    expect(formatMoney(s.endingAvgUnitCostCents)).toBe('130.00');
    expect(formatMoney(s.endingValueCents)).toBe('2600.00');
  });
});

describe('Phase 2: Double-entry GL voucher guard & Kingdee/Yonyou CSV export', () => {
  test('enforces strict debit === credit balance invariant', () => {
    const ok = assertVoucherBalanced({
      sourceType: 'purchase_payable',
      summary: '采购入账',
      lines: [
        {
          accountCode: '1403.02',
          accountName: '原材料',
          summary: '不含税成本',
          debitCents: toCents('10000.00'),
          creditCents: 0n,
        },
        {
          accountCode: '2221.01.01',
          accountName: '进项税额',
          summary: '13% 增值税',
          debitCents: toCents('1300.00'),
          creditCents: 0n,
        },
        {
          accountCode: '2202.02',
          accountName: '应付账款',
          summary: '供应商应付',
          debitCents: 0n,
          creditCents: toCents('11300.00'),
        },
      ],
    });
    expect(formatMoney(ok.totalDebitCents)).toBe('11300.00');
    expect(formatMoney(ok.totalCreditCents)).toBe('11300.00');

    expect(() =>
      assertVoucherBalanced({
        sourceType: 'manual',
        summary: '借贷不平',
        lines: [
          {
            accountCode: '1002',
            accountName: '银行存款',
            summary: '借',
            debitCents: toCents('100.00'),
            creditCents: 0n,
          },
          {
            accountCode: '1122',
            accountName: '应收账款',
            summary: '贷',
            debitCents: 0n,
            creditCents: toCents('99.99'),
          },
        ],
      }),
    ).toThrow(/借贷不平/);
  });

  test('exports standard UTF-8 BOM CSV for both Kingdee and Yonyou', () => {
    const vouchers = [
      {
        voucherDate: '2026-12-28',
        voucherWord: '记',
        voucherNo: 'PZ-202612-0001',
        summary: '原渣处置费收入',
        lines: [
          {
            lineNo: 1,
            accountCode: '1122.01',
            accountName: '应收账款-炉渣处置费',
            summary: '焚烧厂处置费',
            debitAmount: '50000.00',
            creditAmount: '0.00',
          },
          {
            lineNo: 2,
            accountCode: '6001.01',
            accountName: '主营业务收入-炉渣处置费',
            summary: '确认收入',
            debitAmount: '0.00',
            creditAmount: '50000.00',
          },
        ],
      },
    ];
    const kingdee = formatVouchersForExternalErp('kingdee', 'QWCL', vouchers);
    expect(kingdee.startsWith('\ufeff账簿编码,凭证日期,凭证字')).toBe(true);
    expect(kingdee).toContain('QWCL,2026-12-28,记,PZ-202612-0001,1,焚烧厂处置费,1122.01');

    const yonyou = formatVouchersForExternalErp('yonyou', 'QWCL', vouchers);
    expect(yonyou.startsWith('\ufeff账套号,制单日期,凭证类别')).toBe(true);
    expect(yonyou).toContain('QWCL,2026-12-28,记,PZ-202612-0001,2,确认收入,6001.01');
  });
});

describe('Phase 2: WeCom / DingTalk IM webhook notifications', () => {
  test('builds markdown payloads and signs DingTalk HMAC-SHA256 URLs', async () => {
    const wecom = buildImWebhookPayload('wecom', {
      title: '月结锁账',
      severity: 'info',
      category: 'period_lock',
      summary: '2026-11 已锁账',
    });
    expect(wecom.msgtype).toBe('markdown');
    expect((wecom.markdown as { content: string }).content).toContain('2026-11 已锁账');

    const ding = buildImWebhookPayload('dingtalk', {
      title: '重大隐患',
      severity: 'critical',
      category: 'hse_alert',
      summary: '破碎机防护罩缺失',
      details: { 地点: '一号车间' },
    });
    expect((ding.markdown as { title: string; text: string }).title).toContain('高危告警');
    expect((ding.markdown as { title: string; text: string }).text).toContain('一号车间');

    const signed = signDingTalkUrl(
      'https://oapi.dingtalk.com/robot/send?access_token=abc',
      'SEC123456',
      1700000000000,
    );
    expect(signed).toContain('&timestamp=1700000000000&sign=');

    const skipped = await dispatchImNotification(
      {
        title: 'skip test',
        severity: 'info',
        category: 'system_test',
        summary: 'no webhook configured',
      },
      null,
    );
    expect(skipped).toEqual({ sent: false, skipped: true });
  });
});
