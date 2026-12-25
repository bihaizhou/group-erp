// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test as unitTest } from 'vitest';
import { salesProjectCards } from '../../server/providers/sales-project-cards.js';
import { monthlyCloses } from '../../server/providers/sales-futures.js';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { businessDate } from '../../server/providers/business-date.js';
import { executionFixture } from '../helpers/execution.js';

unitTest(
  'daily closes are averaged once per trading day and missing months stay empty',
  () => {
    const quotes = monthlyCloses(
      'callback([{"d":"2026-01-03","c":"10"},{"d":"2026-01-03","c":"10"},{"d":"2026-01-04","c":"13"},{"d":"2026-02-01","c":null},{"d":"2026-03-02","c":"17"}]);',
    );
    expect(quotes).toEqual({
      monthly: { '2026-01': 11.5, '2026-03': 17 },
      lastDate: '2026-03-02',
      daily: { '2026-01-03': 10, '2026-01-04': 13, '2026-03-02': 17 },
    });
    expect(() => monthlyCloses('callback([])')).toThrow();
  },
);

unitTest(
  'product trends respect company scope, priced volumes and confirmed production',
  () => {
    const projects = ['a', 'b', 'c'].map((id) => ({ id, code: id, name: id }));
    const months = ['2026-01', '2026-02'];
    const base = {
      orderId: 'o',
      skuId: 's',
      skuCode: 'M',
      skuName: 'S',
      unitName: 't',
      month: months[0],
    };
    const lines = [
      { ...base, subjectId: 'a', qty: 2, amount: 60 },
      { ...base, subjectId: 'a', qty: 8, amount: null },
      { ...base, subjectId: 'a', qty: 1, amount: 200, skuId: 'other' },
      { ...base, subjectId: 'b', qty: 6, amount: 300 },
      { ...base, subjectId: 'd', qty: 50, amount: 1 },
    ];
    const inputs = {
      production: new Map([
        [
          'a',
          new Map([[months[0], { tons: 40, output: new Map([['s', 4]]) }]]),
        ],
      ]),
      links: new Map([['a/s', 'CU0']]),
    };
    const [a, b, c] = salesProjectCards(projects, months, lines, false, inputs);
    expect(a.avgUnitPrice).toBeNull();
    expect(a.monthly[0].avgUnitPrice).toBeNull();
    expect(a.products[0].symbol).toBe('CU0');
    expect(a.products[0].trend[0]).toMatchObject({
      price: 30,
      amount: 60,
      qty: 10,
      avg: 45,
      perTon: 3,
    });
    expect(a.products[0].trend[1]).toMatchObject({
      price: null,
      avg: null,
      perTon: null,
    });
    expect(b.products[0].trend[0]).toMatchObject({
      price: 50,
      avg: 45,
      perTon: null,
    });
    expect(c.orderCount).toBe(0);
    expect(
      salesProjectCards(projects, months, lines, true, inputs)[0],
    ).toMatchObject({
      amount: null,
      avgUnitPrice: null,
      products: [],
    });
  },
);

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

async function seedSalesAnalytics(
  testApp: Parameters<typeof executionFixture>[0],
  database: Parameters<typeof executionFixture>[1],
) {
  const f = await executionFixture(testApp, database);
  for (const id of [f.a.id, f.b.id]) {
    await database.repository('orgSubjects').updateOne({
      filter: { id },
      values: { type: 'company' },
    });
  }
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
    aluminiumId?: string;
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
        skuId: args.aluminiumId ?? skuId,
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
        selectionInput: {
          kind: 'known',
          skuId: args.aluminiumId ?? skuId,
          unitId: baseUnitId,
          quantity: args.qty,
        },
        materialSnapshot: args.aluminiumId
          ? { ...snap, name: 'Aluminium', code: 'AL', specification: '' }
          : snap,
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
  return {
    f,
    skuId,
    insertOrder,
    partnerIds: [customerA.partnerId, customerB.partnerId],
  };
}

test('never blends iron and aluminium prices, even when both products use tonnes', async ({
  testApp,
  database,
}) => {
  const { f, skuId, insertOrder, partnerIds } = await seedSalesAnalytics(
    testApp,
    database,
  );
  const aluminium = await f.create('/materials/skus', {
    name: 'Aluminium',
    materialNameId: f.m.name.id,
    baseUnitId: f.m.each.id,
    managementMode: 'stock',
    attributeValues: { model: 'AL' },
  });
  await insertOrder({
    subjectId: f.a.id,
    warehouseId: String(f.warehouse.id),
    partnerId: partnerIds[0],
    partnerName: 'Alpha Steel',
    occurredOn: monthDate(0),
    qty: '2',
    unitPrice: '14500',
    aluminiumId: aluminium.id,
  });
  const data = async (id?: string) =>
    (
      await (
        await f.admin.fetch(
          '/sales/analytics?months=3&subjectId=' +
            f.a.id +
            (id ? '&skuId=' + id : ''),
        )
      ).json()
    ).data;
  const mixed = await data();
  expect(mixed.summary).toMatchObject({
    avgUnitPrice: null,
    groupAvgUnitPrice: null,
    minUnitPrice: null,
    maxUnitPrice: null,
    priceChangePct: null,
    totalAmount: 163000,
  });
  expect(mixed.monthlyTrend[2]).toMatchObject({
    avgUnitPrice: null,
    groupAvgUnitPrice: null,
  });
  expect(
    mixed.companyComparison.find(
      (c: { subjectId: string }) => c.subjectId === f.a.id,
    ).avgUnitPrice,
  ).toBeNull();
  expect(mixed.skuBreakdown).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ skuId, avgUnitPrice: 536 }),
      expect.objectContaining({ skuId: aluminium.id, avgUnitPrice: 14500 }),
    ]),
  );
  expect((await data(skuId)).summary.avgUnitPrice).toBe(536);
  expect((await data(aluminium.id)).summary.avgUnitPrice).toBe(14500);
}, 120000);

test('GET /sales/analytics computes longitudinal price/volume trends, cross-company benchmarks, and respects price masking', async ({
  testApp,
  database,
}) => {
  const { f, skuId } = await seedSalesAnalytics(testApp, database);

  const mapping = { subjectId: f.a.id, skuId, symbol: 'CU0', version: 0 };
  // The retired sales endpoint cannot mutate a shared material, even as admin.
  expect((await f.admin.fetch('/sales/futures', jsonPut(mapping))).status).toBe(
    404,
  );
  const get = async (url: string) =>
    (await (await f.admin.fetch(url)).json()).data;
  const list = async (id: unknown) =>
    (await get('/sales/futures?subjectId=' + id)).mappings;
  const path = '/materials/skus/' + skuId;
  const before = await get(path);
  const standard = '/materials/names/' + before.materialNameId;
  const patch = async (url: string, futuresSymbol: string, version?: number) =>
    f.admin.fetch(url, {
      ...jsonPut({
        futuresSymbol,
        version: version ?? (await get(url)).version,
        reason: 'Benchmark test',
      }),
      method: 'PATCH',
    });
  expect(before.futuresSymbol).toBeUndefined();
  expect((await patch(path, 'CU0')).status).toBeGreaterThanOrEqual(400);
  const tag = (await get('/materials/tags?q=ERP_PRODUCT'))[0];
  await f.create('/materials/tagLinks', {
    name: 'Product group',
    tagId: tag.id,
    targetKind: 'names',
    targetId: before.materialNameId,
  });
  expect(
    (await get('/materials/skus?futures=unlinked')).map(
      (v: { id: string }) => v.id,
    ),
  ).toContain(skuId);
  const rev = (await get(standard)).version;
  expect((await patch(standard, 'CU0', rev)).status).toBe(200);
  expect((await patch(standard, 'AL0', rev)).status).toBe(409);
  expect((await get(path)).futuresSymbol).toMatchObject({
    value: 'INHERIT',
    effective: 'CU0',
  });
  expect(await list(f.a.id)).toContainEqual({ skuId, symbol: 'CU0' });
  expect(await list(f.b.id)).toContainEqual({ skuId, symbol: 'CU0' });
  const shared = (
    await get('/sales/analytics?subjectId=' + f.a.id + '&months=3')
  ).projectCards;
  for (const id of [f.a.id, f.b.id])
    expect(
      shared.find((c: { id: string }) => c.id === id).products[0].symbol,
    ).toBe('CU0');
  expect((await patch(path, 'invalid')).status).toBeGreaterThanOrEqual(400);
  expect((await patch(path, 'AL0')).status).toBe(200);
  expect(await list(f.b.id)).toContainEqual({ skuId, symbol: 'AL0' });
  expect((await patch(path, 'NONE')).status).toBe(200);
  expect(await list(f.a.id)).toEqual([]);
  expect((await patch(path, 'INHERIT')).status).toBe(200);
  expect(await list(f.b.id)).toContainEqual({ skuId, symbol: 'CU0' });
  expect((await patch(standard, 'NONE')).status).toBe(200);
  expect(await list(f.b.id)).toEqual([]);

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

  const maskedCards = await maskedUser.session.fetch(
    `/sales/analytics?subjectId=${f.a.id}&months=3`,
  );
  const maskedProjects = (await maskedCards.json()).data.projectCards;
  expect(maskedProjects.length).toBeGreaterThan(0);
  for (const project of maskedProjects) {
    expect(project.amount).toBeNull();
    expect(project.avgUnitPrice).toBeNull();
    for (const month of project.monthly) {
      expect(month.amount).toBeNull();
      expect(month.avgUnitPrice).toBeNull();
    }
  }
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

test('GET /sales/analytics limits comparisons, filters and group totals to authorized sales companies', async ({
  testApp,
  database,
}) => {
  const { f, skuId, partnerIds } = await seedSalesAnalytics(testApp, database);
  const other = await f.create('/organization/subjects', {
    code: randomUUID(),
    name: 'Other company',
    type: 'group',
  });
  await f.grant(f.reviewer.user.id, 'sales.orders', ['read'], [f.a.id]);
  await f.grant(f.agent.user.id, 'sales.orders', ['read'], [f.a.id, f.b.id]);
  await f.grant(f.applicant.user.id, 'sales.orders', ['read'], [f.b.id]);
  const deniedWrite = await f.reviewer.session.fetch(
    '/sales/futures',
    jsonPut({ subjectId: f.a.id, skuId, symbol: 'CU0', version: 0 }),
  );
  expect([403, 404]).toContain(deniedWrite.status);
  const outside = await f.reviewer.session.fetch(
    `/sales/futures?subjectId=${f.b.id}`,
  );
  expect([400, 403, 404, 412]).toContain(outside.status);
  const query = `/sales/analytics?months=3&skuId=${skuId}`;
  const company = async (session: typeof f.reviewer.session, id: string) => {
    const response = await session.fetch(`${query}&subjectId=${id}`);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  await database.repository('orgSubjects').updateOne({
    filter: { id: other.id },
    values: { type: 'company' },
  });
  const unit = await f.create('/organization/units', {
    code: 'SALES-PRD',
    name: 'Production',
    type: 'department',
    subjectId: f.a.id,
  });
  const now = new Date();
  const common = {
    subjectId: f.a.id,
    unitId: unit.id,
    createdBy: 'test',
    updatedBy: 'test',
    createdAt: now,
    updatedAt: now,
  };
  for (const [shift, status] of [
    ['day', 'confirmed'],
    ['night', 'draft'],
  ]) {
    const reportId = randomUUID();
    await database.repository('prdShiftReports').createOne({
      values: {
        ...common,
        id: reportId,
        shift,
        reportDate: businessDate('Asia/Shanghai'),
        status,
        processedQuantity: '100',
      },
    });
    await database.repository('prdShiftReportMaterials').createOne({
      values: {
        ...common,
        id: randomUUID(),
        reportId,
        skuId,
        role: 'product',
        quantity: status === 'confirmed' ? '10' : '80',
      },
    });
  }
  const cards = async (session: typeof f.reviewer.session) => {
    const res = await session.fetch(
      `/sales/analytics?months=3&subjectId=${f.a.id}`,
    );
    expect(res.status).toBe(200);
    return (await res.json()).data.projectCards as {
      id: string;
      products: { trend: { avg: number | null; perTon: number | null }[] }[];
      monthly: { orderCount: number; amount: number | null }[];
    }[];
  };
  const single = await cards(f.reviewer.session);
  expect(single).toMatchObject([
    { id: f.a.id, orderCount: 2, amount: 134000, avgUnitPrice: 536 },
  ]);
  expect(single[0].monthly).toMatchObject([
    { orderCount: 0, amount: null },
    { orderCount: 1, amount: 50000 },
    { orderCount: 1, amount: 84000 },
  ]);
  expect(single[0].products[0].trend[2]).toMatchObject({
    avg: 560,
    perTon: null,
  });
  const multiple = await cards(f.agent.session);
  expect(multiple).toHaveLength(2);
  expect(multiple.find((item) => item.id === f.b.id)).toMatchObject({
    orderCount: 1,
    amount: 150000,
    avgUnitPrice: 600,
  });
  const adminCards = await cards(f.admin);
  expect(
    adminCards.find((item) => item.id === f.a.id)?.products[0].trend[2],
  ).toMatchObject({ avg: 585, perTon: 56 });
  const ops = await f.admin.fetch('/sales/analytics?scope=company&months=3');
  expect((await ops.json()).data.projectCards).toHaveLength(adminCards.length);
  expect(adminCards.find((item) => item.id === other.id)).toMatchObject({
    orderCount: 0,
    amount: null,
    avgUnitPrice: null,
  });
  const restricted = await company(f.reviewer.session, f.a.id);
  expect(restricted.canCompareAllCompanies).toBe(false);
  expect(restricted.companyComparison).toHaveLength(1);
  expect(restricted.companyComparison[0]).toMatchObject({
    subjectId: f.a.id,
    quantity: 250,
    shareOfGroupQtyPct: 100,
    canDrillDown: true,
  });
  expect(restricted.skuOptions[0]).toMatchObject({
    totalQty: 250,
    orderCount: 2,
  });
  expect(restricted.summary.groupAvgUnitPrice).toBe(536);
  expect(restricted.monthlyTrend[2].groupAvgUnitPrice).toBe(560);
  expect(restricted.skuBreakdown[0].groupAvgUnitPrice).toBe(536);
  expect(JSON.stringify(restricted)).not.toContain(f.b.id);
  expect(JSON.stringify(restricted)).not.toContain('Beta Foundry');

  const override = await f.reviewer.session.fetch(`${query}&scope=group`);
  expect(override.status).toBe(200);
  expect((await override.json()).data.summary.totalAmount).toBe(134000);
  for (const [session, subjectId] of [
    [f.reviewer.session, f.b.id],
    [f.agent.session, other.id],
    [f.applicant.session, f.a.id],
  ] as const) {
    const denied = await session.fetch(`${query}&subjectId=${subjectId}`);
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.reason).toBe('STOCK_FORBIDDEN');
  }
  const delegated = await company(f.applicant.session, f.b.id);
  expect(delegated.summary.totalAmount).toBe(150000);
  expect(delegated.companyComparison).toHaveLength(1);
  const delegatedDefault = await f.applicant.session.fetch(query);
  expect(delegatedDefault.status).toBe(200);
  expect((await delegatedDefault.json()).data.subjectId).toBe(f.b.id);
  for (const session of [f.agent.session, f.admin]) {
    const group = await session.fetch(`${query}&scope=group`);
    expect(group.status).toBe(200);
    const body = (await group.json()).data;
    expect(body.scope).toBe('group');
    expect(body.summary).toMatchObject({
      totalQty: 500,
      totalAmount: 284000,
      groupAvgUnitPrice: 568,
    });
    expect(body.companyComparison).toHaveLength(2);
    // The administrator also sees customers for other SKUs in the window.
    const customers = body.customerOptions.map(({ id }: { id: string }) => id);
    expect(customers).toEqual(expect.arrayContaining(partnerIds));
    if (session === f.agent.session) expect(customers).toHaveLength(2);
  }
}, 180_000);
