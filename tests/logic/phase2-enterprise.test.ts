import { describe, expect, test } from 'vitest';
import type { DatabaseManager } from '@nocobase/db';
import {
  assertVoucherBalanced,
  computeMovingWeightedCostReport,
  carryoverDraft,
  formatVouchersForExternalErp,
  runMovingWeightedAverage,
} from '../../server/providers/cost-voucher-service.js';
import {
  formatMoney,
  formatTons,
  toCents,
  toMilliTons,
} from '../../server/providers/decimal.js';
import {
  buildImWebhookPayload,
  dispatchImNotification,
  signDingTalkUrl,
  validateSafeWebhookUrl,
} from '../../server/providers/im-webhook.js';
import { assertFinanceFourEyes } from '../../server/providers/finance-governance.js';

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

  test('absorbs productionIssue WIP cost into multi-metal productionReceipt outputs and recognizes execution issue/initial kinds', async () => {
    const tables: Record<string, Record<string, unknown>[]> = {
      materialSkus: [
        { id: 'sku-slag', code: 'SLAG-RAW', name: '进厂原炉渣' },
        { id: 'sku-chem', code: 'CHEM-FLOT', name: '选矿药剂' },
        { id: 'sku-liner', code: 'PART-LINER', name: '球磨机衬板' },
        { id: 'sku-iron', code: 'MET-IRON-CRUSH', name: '破碎铁' },
        { id: 'sku-al', code: 'MET-AL-LARGE', name: '大铝块' },
        { id: 'sku-sand', code: 'SAND-ECO', name: '环保再生砂' },
      ],
      purchaseOrderLines: [
        {
          id: 'pol-chem',
          subjectId: 'co-1',
          skuId: 'sku-chem',
          unitPrice: '1800.00',
        },
        {
          id: 'pol-liner',
          subjectId: 'co-1',
          skuId: 'sku-liner',
          unitPrice: '2500.00',
        },
        // Rogue subsidiary price MUST NOT leak into co-1 costing
        {
          id: 'pol-rogue',
          subjectId: 'co-2',
          skuId: 'sku-chem',
          unitPrice: '999999.00',
        },
      ],
      salesPriceLists: [
        {
          id: 'future',
          subjectId: 'co-1',
          skuId: 'sku-iron',
          status: 'active',
          unitPrice: '8000',
          effectiveFrom: '2027-01-01',
        },
        {
          id: 'past',
          subjectId: 'co-1',
          skuId: 'sku-al',
          status: 'active',
          unitPrice: '10',
          effectiveTo: '2026-11-30',
        },
        {
          id: 'pl-iron',
          subjectId: 'co-1',
          skuId: 'sku-iron',
          unitPrice: '2150.00',
          status: 'active',
        },
        {
          id: 'pl-al',
          subjectId: 'co-1',
          skuId: 'sku-al',
          unitPrice: '13800.00',
          status: 'active',
        },
        {
          id: 'pl-sand',
          subjectId: 'co-1',
          skuId: 'sku-sand',
          unitPrice: '38.00',
          status: 'active',
        },
      ],
      salesOrderLines: [
        // Rogue subsidiary sales price MUST NOT leak into co-1 joint-cost market reference
        {
          id: 'sol-rogue',
          subjectId: 'co-2',
          skuId: 'sku-iron',
          unitPrice: '999999.00',
        },
      ],
      prdSlagWeighbills: [
        {
          id: 'wb-1',
          subjectId: 'co-1',
          skuId: 'sku-slag',
          stockDocumentId: 'doc-wb-in',
          settlementMode: 'purchase_cost',
          unitPrice: '20.00',
          amount: '1000.00',
          status: 'active',
        },
      ],
      stockDocuments: [
        {
          id: 'doc-wb-in',
          subjectId: 'co-1',
          kind: 'productionReceipt',
          direction: 'inbound',
          status: 'posted',
          occurredOn: '2026-12-01',
        },
        {
          id: 'doc-po-in',
          subjectId: 'co-1',
          kind: 'purchaseReceipt',
          direction: 'inbound',
          status: 'posted',
          occurredOn: '2026-12-01',
        },
        {
          id: 'doc-req-issue',
          subjectId: 'co-1',
          kind: 'issue',
          direction: 'outbound',
          status: 'posted',
          occurredOn: '2026-12-02',
        },
        {
          id: 'doc-prod-issue',
          subjectId: 'co-1',
          kind: 'productionIssue',
          direction: 'outbound',
          status: 'posted',
          occurredOn: '2026-12-03',
        },
        {
          id: 'doc-prod-rcpt',
          subjectId: 'co-1',
          kind: 'productionReceipt',
          direction: 'inbound',
          status: 'posted',
          occurredOn: '2026-12-03',
        },
        {
          id: 'doc-sales-ship',
          subjectId: 'co-1',
          kind: 'salesShipment',
          direction: 'outbound',
          status: 'posted',
          occurredOn: '2026-12-04',
        },
      ],
      stockDocumentLines: [
        {
          subjectId: 'co-1',
          documentId: 'doc-wb-in',
          skuId: 'sku-slag',
          quantity: '50',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-po-in',
          skuId: 'sku-chem',
          quantity: '2',
          purchaseOrderLineId: 'pol-chem',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-po-in',
          skuId: 'sku-liner',
          quantity: '4',
          purchaseOrderLineId: 'pol-liner',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-req-issue',
          skuId: 'sku-liner',
          quantity: '2',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-prod-issue',
          skuId: 'sku-slag',
          quantity: '50',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-prod-issue',
          skuId: 'sku-chem',
          quantity: '0.5',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-prod-rcpt',
          skuId: 'sku-iron',
          quantity: '4',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-prod-rcpt',
          skuId: 'sku-al',
          quantity: '1',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-prod-rcpt',
          skuId: 'sku-sand',
          quantity: '35',
        },
        {
          subjectId: 'co-1',
          documentId: 'doc-sales-ship',
          skuId: 'sku-iron',
          quantity: '2',
        },
      ],
    };

    const fakeDb = {
      repository(name: string) {
        return {
          async findMany(opts?: {
            filter?: Record<string, unknown>;
            limit?: number;
            offset?: number;
          }) {
            const rows = (tables[name] ?? []).filter((r) =>
              opts?.filter
                ? Object.entries(opts.filter).every(([k, v]) => r[k] === v)
                : true,
            );
            const offset = opts?.offset ?? 0;
            const limit = opts?.limit ?? rows.length;
            return rows.slice(offset, offset + limit);
          },
        };
      },
    } as unknown as DatabaseManager;

    const report = await computeMovingWeightedCostReport(
      fakeDb,
      'co-1',
      '2026-12',
    );
    expect(report.allocation[0]).toMatchObject({
      basis: 'market',
      missing: [],
    });
    expect(report.totals.periodSalesCost).toBeGreaterThan(0);
    expect(report.totals.periodIssueCost).toBe(5000);
    const draft = carryoverDraft('2026-12', report.totals)!;
    expect(draft.lines.find((l) => l.accountCode === '6602')?.debitCents).toBe(
      500000n,
    );
    expect(
      draft.lines.find((l) => l.accountCode === '1403.02')?.creditCents,
    ).toBe(500000n);
    expect(
      Number(draft.lines.find((l) => l.accountCode === '6401')?.debitCents) /
        100,
    ).toBe(report.totals.periodSalesCost);
    expect(Number(assertVoucherBalanced(draft).totalDebitCents) / 100).toBe(
      report.totals.periodOutboundCost,
    );
    const byCode = new Map(report.items.map((r) => [r.skuCode, r]));

    // Maintenance spare issue ('issue' kind) recognized: 2 of 4 liners issued = 5000.00
    expect(byCode.get('PART-LINER')?.outboundQty).toBe(2);
    expect(byCode.get('PART-LINER')?.outboundCost).toBe(5000);
    expect(byCode.get('PART-LINER')?.endingValue).toBe(5000);

    // WIP pool = 50t raw slag (1000.00) + 0.5t flotation agent (900.00) = 1900.00
    expect(report.totals.wipTransferCost).toBe(1900);
    const absorbed =
      (byCode.get('MET-IRON-CRUSH')?.inboundCost ?? 0) +
      (byCode.get('MET-AL-LARGE')?.inboundCost ?? 0) +
      (byCode.get('SAND-ECO')?.inboundCost ?? 0);
    expect(Math.round(absorbed * 100)).toBe(190000);

    // Finished crushed iron now carries absorbed cost & COGS on sales shipment
    expect((byCode.get('MET-IRON-CRUSH')?.inboundCost ?? 0) > 0).toBe(true);
    expect((byCode.get('MET-IRON-CRUSH')?.outboundCost ?? 0) > 0).toBe(true);

    // Company-wide cost conservation holds without double-counting WIP transfer
    expect(
      Math.round(
        (report.totals.inboundCost - report.totals.outboundCost) * 100,
      ),
    ).toBe(Math.round(report.totals.endingValue * 100));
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
    expect(kingdee).toContain(
      'QWCL,2026-12-28,记,PZ-202612-0001,1,焚烧厂处置费,1122.01',
    );

    const yonyou = formatVouchersForExternalErp('yonyou', 'QWCL', vouchers);
    expect(yonyou.startsWith('\ufeff账套号,制单日期,凭证类别')).toBe(true);
    expect(yonyou).toContain(
      'QWCL,2026-12-28,记,PZ-202612-0001,2,确认收入,6001.01',
    );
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
    expect((wecom.markdown as { content: string }).content).toContain(
      '2026-11 已锁账',
    );

    const ding = buildImWebhookPayload('dingtalk', {
      title: '重大隐患',
      severity: 'critical',
      category: 'hse_alert',
      summary: '破碎机防护罩缺失',
      details: { 地点: '一号车间' },
    });
    expect((ding.markdown as { title: string; text: string }).title).toContain(
      '高危告警',
    );
    expect((ding.markdown as { title: string; text: string }).text).toContain(
      '一号车间',
    );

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

    // SSRF allowlist protection
    expect(
      validateSafeWebhookUrl(
        'https://oapi.dingtalk.com/robot/send?access_token=abc',
        'dingtalk',
      ).ok,
    ).toBe(true);
    expect(
      validateSafeWebhookUrl(
        'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc',
        'wecom',
      ).ok,
    ).toBe(true);
    expect(
      validateSafeWebhookUrl('http://169.254.169.254/latest/meta-data').ok,
    ).toBe(false);
    expect(validateSafeWebhookUrl('https://evil.example.com/hook').ok).toBe(
      false,
    );
    expect(
      validateSafeWebhookUrl('http://oapi.dingtalk.com/robot/send').ok,
    ).toBe(false);
  });

  test('enforces four-eyes SoD on high-risk finance actions', () => {
    expect(() =>
      assertFinanceFourEyes({
        actorId: 'u-acct-1',
        originActorId: 'u-acct-1',
        isSuperAdmin: false,
        canApprove: false,
        actionLabel: '反结账',
      }),
    ).toThrow(/内控双人复核拦截/);

    // Different reviewer passes
    expect(() =>
      assertFinanceFourEyes({
        actorId: 'u-acct-2',
        originActorId: 'u-acct-1',
        isSuperAdmin: false,
        canApprove: false,
        actionLabel: '反结账',
      }),
    ).not.toThrow();

    // Finance approver passes
    expect(() =>
      assertFinanceFourEyes({
        actorId: 'u-acct-1',
        originActorId: 'u-acct-1',
        isSuperAdmin: false,
        canApprove: true,
        actionLabel: '反结账',
      }),
    ).not.toThrow();
  });
});
