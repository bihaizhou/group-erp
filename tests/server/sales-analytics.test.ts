// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { businessDate } from '../../server/providers/business-date.js';
import { executionFixture } from '../helpers/execution.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});

const jsonPut = (body: unknown) => ({
  method: 'PUT',
  headers: {
    'content-type': 'application/json',
    origin: 'http://localhost',
    'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
  },
  body: JSON.stringify(body),
});

function monthDate(monthsAgo: number, day = 10): string {
  const today = businessDate('Asia/Shanghai');
  const [y, m] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - monthsAgo, day));
  return d.toISOString().slice(0, 10);
}

test('GET /sales/analytics computes longitudinal price/volume trends, cross-company benchmarks, and respects price masking', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const now = new Date();
  const skuId = String(f.m.sku.id);
  const baseUnitId = String(f.m.each.id);
  const warehouseAId = String(f.warehouse.id);
  const warehouseB = (await f.create('/materials/warehouses', {
    name: 'Company B sales warehouse',
    subjectId: f.b.id,
  })) as { id: string };
  const warehouseBId = String(warehouseB.id);
  const snap = {
    code: 'SLAG-FE-01',
    name: 'Crushed Iron',
    baseUnitName: 't',
    unitName: 't',
    specification: 'Fe>=80%',
  };

  const customerA = (await f.create('/sales/customers', {
    subjectId: f.a.id,
    code: `C-A-${randomUUID().slice(0, 6)}`,
    name: 'Alpha Steel',
    notes: '',
    requestKey: randomUUID(),
  })) as { partnerId: string };

  const customerB = (await f.create('/sales/customers', {
    subjectId: f.b.id,
    code: `C-B-${randomUUID().slice(0, 6)}`,
    name: 'Beta Foundry',
    notes: '',
    requestKey: randomUUID(),
  })) as { partnerId: string };

  const insertOrder = async (args: {
    subjectId: string;
    warehouseId: string;
    partnerId: string;
    partnerName: string;
    occurredOn: string;
    qty: string;
    unitPrice: string;
    fulfilled?: string;
    status?: string;
  }) => {
    const orderId = randomUUID();
    await database.repository('salesOrders').createOne({
      values: {
        id: orderId,
        code: `SO-${randomUUID().slice(0, 8)}`,
        subjectId: args.subjectId,
        warehouseId: args.warehouseId,
        partnerId: args.partnerId,
        partnerSnapshot: { name: args.partnerName },
        currency: 'CNY',
        deliveryOn: null,
        deliveryTerms: '',
        occurredOn: args.occurredOn,
        reason: 'Analytics test order',
        notes: '',
        nonce: randomUUID(),
        status: args.status ?? 'approved',
        statusChangedAt: now,
        revision: 1,
        lifecycleVersion: 1,
        contentVersion: 1,
        reviewRound: 1,
        createdBy: 'test-seed',
        updatedBy: 'test-seed',
        createdAt: now,
        updatedAt: now,
      } as never,
    });
    await database.repository('salesOrderLines').createOne({
      values: {
        id: randomUUID(),
        orderId,
        subjectId: args.subjectId,
        skuId,
        unitId: baseUnitId,
        baseUnitId,
        lineNo: 1,
        revision: 1,
        status: 'active',
        nonce: randomUUID(),
        quantity: args.qty,
        baseQuantity: args.qty,
        numeratorSnapshot: '1',
        denominatorSnapshot: '1',
        fulfilledQuantity: args.fulfilled ?? '0',
        returnedQuantity: '0',
        replacementQuantity: '0',
        closedQuantity: '0',
        unitPrice: args.unitPrice,
        managementModeSnapshot: 'standard',
        selectionInput: { kind: 'known', skuId, unitId: baseUnitId, quantity: args.qty },
        materialSnapshot: snap,
        notes: '',
      } as never,
    });
  };

  // Company A:
  // - 1 month ago: 100 t @ 500 CNY/t = 50,000
  // - Current month: 150 t @ 560 CNY/t = 84,000 (fulfilled 80 t)
  // => Company A 3m totals: 250 t, 134,000 CNY, weighted avg = 536.00 CNY/t
  // - Prior 3m window (4 months ago): 200 t @ 450 CNY/t = 90,000
  await insertOrder({
    subjectId: f.a.id,
    warehouseId: warehouseAId,
    partnerId: customerA.partnerId,
    partnerName: 'Alpha Steel',
    occurredOn: monthDate(4),
    qty: '200',
    unitPrice: '450',
  });
  await insertOrder({
    subjectId: f.a.id,
    warehouseId: warehouseAId,
    partnerId: customerA.partnerId,
    partnerName: 'Alpha Steel',
    occurredOn: monthDate(1),
    qty: '100',
    unitPrice: '500',
  });
  await insertOrder({
    subjectId: f.a.id,
    warehouseId: warehouseAId,
    partnerId: customerA.partnerId,
    partnerName: 'Alpha Steel',
    occurredOn: monthDate(0),
    qty: '150',
    unitPrice: '560',
    fulfilled: '80',
  });
  // Cancelled order should be ignored
  await insertOrder({
    subjectId: f.a.id,
    warehouseId: warehouseAId,
    partnerId: customerA.partnerId,
    partnerName: 'Alpha Steel',
    occurredOn: monthDate(0),
    qty: '999',
    unitPrice: '100',
    status: 'cancelled',
  });

  // Company B:
  // - Current month: 250 t @ 600 CNY/t = 150,000
  // => Group 3m totals for SKU: 500 t, 284,000 CNY, group avg = 568.00 CNY/t
  await insertOrder({
    subjectId: f.b.id,
    warehouseId: warehouseBId,
    partnerId: customerB.partnerId,
    partnerName: 'Beta Foundry',
    occurredOn: monthDate(0),
    qty: '250',
    unitPrice: '600',
  });

  // 1. Admin query for Company A, 3-month window, filtered by SKU
  const res = await f.admin.fetch(
    `/sales/analytics?subjectId=${f.a.id}&months=3&skuId=${skuId}`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()).data;

  expect(body.priceMasked).toBe(false);
  expect(body.canCompareAllCompanies).toBe(true);
  expect(body.summary.totalQty).toBe(250);
  expect(body.summary.prevPeriodQty).toBe(200);
  expect(body.summary.qtyChangePct).toBe(25);
  expect(body.summary.totalAmount).toBe(134000);
  expect(body.summary.avgUnitPrice).toBe(536);
  expect(body.summary.minUnitPrice).toBe(500);
  expect(body.summary.maxUnitPrice).toBe(560);
  expect(body.summary.groupAvgUnitPrice).toBe(568);
  expect(body.summary.vsGroupPricePct).toBe(-5.6);

  // Longitudinal monthly points
  expect(body.monthlyTrend).toHaveLength(3);
  const prevMonthSlot = body.monthlyTrend[1];
  const currMonthSlot = body.monthlyTrend[2];
  expect(prevMonthSlot.quantity).toBe(100);
  expect(prevMonthSlot.avgUnitPrice).toBe(500);
  expect(currMonthSlot.quantity).toBe(150);
  expect(currMonthSlot.avgUnitPrice).toBe(560);
  // Current month group avg = (150*560 + 250*600) / 400 = 234000 / 400 = 585
  expect(currMonthSlot.groupAvgUnitPrice).toBe(585);

  // Cross-company horizontal comparison
  expect(body.companyComparison).toHaveLength(2);
  const rowA = body.companyComparison.find(
    (c: { subjectId: string }) => c.subjectId === f.a.id,
  );
  const rowB = body.companyComparison.find(
    (c: { subjectId: string }) => c.subjectId === f.b.id,
  );
  expect(rowA).toMatchObject({
    isCurrentCompany: true,
    quantity: 250,
    avgUnitPrice: 536,
    vsGroupPriceDiff: -32,
    vsGroupPricePct: -5.6,
    shareOfGroupQtyPct: 50,
  });
  expect(rowB).toMatchObject({
    isCurrentCompany: false,
    quantity: 250,
    avgUnitPrice: 600,
    vsGroupPriceDiff: 32,
    vsGroupPricePct: 5.6,
    shareOfGroupQtyPct: 50,
  });

  // 2. Shipped quantity basis (metricMode=shipped)
  const shippedRes = await f.admin.fetch(
    `/sales/analytics?subjectId=${f.a.id}&months=3&skuId=${skuId}&metricMode=shipped`,
  );
  expect(shippedRes.status).toBe(200);
  const shippedBody = (await shippedRes.json()).data;
  expect(shippedBody.summary.totalQty).toBe(80);
  expect(shippedBody.summary.avgUnitPrice).toBe(560);

  // 3. Field-level price masking check
  const maskKey = `fp-sales-analytics-mask-${randomUUID().slice(0, 6)}`;
  await f.authz.permissionSets.create({ key: maskKey, grants: [] });
  const maskedUser = await f.person('Masked sales analytics user');
  await f.grant(maskedUser.user.id, 'sales.orders', ['read']);
  await f.authz.permissionSets.assign({
    permissionSet: maskKey,
    subject: { type: 'user', id: maskedUser.user.id },
  });
  const policyRes = await f.admin.fetch(
    '/field-policies',
    jsonPut({
      permissionSetKey: maskKey,
      requestKey: randomUUID(),
      policies: [
        {
          resource: 'execution.document.line',
          field: 'unitPrice',
          access: 'hidden',
        },
      ],
    }),
  );
  expect(policyRes.status).toBe(200);

  const maskedRes = await maskedUser.session.fetch(
    `/sales/analytics?subjectId=${f.a.id}&months=3&skuId=${skuId}`,
  );
  expect(maskedRes.status).toBe(200);
  const maskedBody = (await maskedRes.json()).data;
  expect(maskedBody.priceMasked).toBe(true);
  expect(maskedBody.summary.totalQty).toBe(250);
  expect(maskedBody.summary.avgUnitPrice).toBeNull();
  expect(maskedBody.summary.totalAmount).toBeNull();
  expect(maskedBody.summary.groupAvgUnitPrice).toBeNull();
  for (const m of maskedBody.monthlyTrend) {
    expect(m.avgUnitPrice).toBeNull();
    expect(m.amount).toBeNull();
    expect(m.groupAvgUnitPrice).toBeNull();
  }
  for (const co of maskedBody.companyComparison) {
    expect(co.avgUnitPrice).toBeNull();
    expect(co.amount).toBeNull();
    expect(co.vsGroupPriceDiff).toBeNull();
  }
});
