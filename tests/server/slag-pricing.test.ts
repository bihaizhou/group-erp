// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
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

import {
  jointCostWeights,
  voucherMonthEnd,
} from '../../server/providers/cost-voucher-service.js';

test('pending intake blocks close until exactly one settlement, zero contract is intentional', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const subjectId = f.a.id,
    period = '2026-12';
  const post = (path: string, body = {}) =>
    f.admin.fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: JSON.stringify(body),
    });
  const sourceName = 'Demo utility',
    settlementMode = 'disposal_fee';
  const record = async (businessDate: string) => {
    const res = await post('/slag/weighbills', {
      subjectId,
      sourceName,
      settlementMode,
      plateNo: 'A12345',
      grossTons: 42,
      tareTons: 12,
      businessDate,
    });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    return body.data;
  };
  const first = await record('2026-12-15');
  expect(first.pricingState).toBe('pending');
  const route = '/slag/weighbills/' + first.id + '/reprice';
  expect((await post(route)).status).toBe(409);
  for (const path of ['/finance/periods/close', '/finance/vouchers/generate'])
    expect((await post(path, { subjectId, period })).status, path).toBe(409);
  const contract = async (
    unitPrice: number,
    effectiveFrom: string,
    effectiveTo: string,
  ) => {
    const res = await post('/slag/source-prices', {
      subjectId,
      sourceName,
      settlementMode,
      unitPrice,
      effectiveFrom,
      effectiveTo,
    });
    expect(res.ok, await res.text()).toBe(true);
  };
  await contract(45, '2026-12-01', '2026-12-15');
  const res = await post(route);
  expect((await res.json()).data).toMatchObject({
    pricingState: 'priced',
    amount: '1350.00',
  });
  expect((await post(route)).status).toBe(409);
  expect(
    await database
      .repository('finPayables')
      .count({ filter: { subjectId, sourceId: first.id } }),
  ).toBe(1);
  await contract(0, '2026-12-16', '2026-12-17');
  expect(await record('2026-12-17')).toMatchObject({
    pricingState: 'priced',
    amount: '0.00',
  });
  const generate = () =>
    post('/finance/vouchers/generate', { subjectId, period });
  const created = await generate();
  expect(created.status).toBe(200);
  const drafts = (await created.json()).data.items;
  expect(drafts).toHaveLength(1);
  expect(drafts[0]).toMatchObject({
    sourceType: 'disposal_fee',
    status: 'draft',
  });
  const draftId = drafts[0].id;
  const vouchers = database.repository('finVouchers');
  const lines = database.repository('finVoucherLines');
  expect(await lines.count({ filter: { voucherId: draftId } })).toBe(2);
  const preserved = [];
  for (const [status, sourceType] of [
    ['draft', 'manual'],
    ['exported', 'raw_slag_purchase'],
    ['posted', 'sales_receivable'],
  ]) {
    const id = randomUUID();
    await vouchers.createOne({
      values: {
        ...drafts[0],
        id,
        status,
        sourceType,
        voucherNo: 'PZ-202612-000' + (preserved.length + 2),
      },
    });
    preserved.push(id);
  }
  const voided = await post('/slag/weighbills/' + first.id + '/void', {
    reason: '取消入厂记录',
  });
  expect(voided.status).toBe(200);
  const regenerated = await generate();
  expect(regenerated.status).toBe(200);
  expect((await regenerated.json()).data.generated).toBe(0);
  expect(await vouchers.exists({ filter: { id: draftId } })).toBe(false);
  expect(await lines.count({ filter: { voucherId: draftId } })).toBe(0);
  for (const id of preserved) {
    expect(await vouchers.exists({ filter: { id } })).toBe(true);
  }
  expect((await record('2026-12-18')).pricingState).toBe('pending');
  expect(
    ['2024-02', '2025-02', '2026-04', '2026-12'].map(voucherMonthEnd),
  ).toEqual(['2024-02-29', '2025-02-28', '2026-04-30', '2026-12-31']);
  const a = { sku: 'a', quantity: 3n, unit: 't', price: '1.25' },
    b = { sku: 'b', quantity: 2n, unit: 't' };
  expect(jointCostWeights([a, b])).toEqual({
    missing: ['b'],
    weights: [3n, 2n],
  });
  expect(jointCostWeights([b, b]).weights).toEqual([2n, 2n]);
  expect(jointCostWeights([a, { ...b, price: '2' }]).weights).toEqual([
    375n,
    400n,
  ]);
  expect(() => jointCostWeights([a, { ...b, unit: 'kg' }])).toThrow();
});

test('propagates VAT from slag contracts and POs to weighbills, payables, and 3-line VAT vouchers; persists purpose GL accounts without disturbing in-flight requisitions', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const subjectId = f.a.id;
  const period = '2026-11';
  const post = (path: string, body = {}, method = 'POST') =>
    f.admin.fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      body: JSON.stringify(body),
    });

  // 1. Disposal fee contract with 6% VAT
  const disposalContractRes = await post('/slag/source-prices', {
    subjectId,
    sourceName: 'East WTE Plant',
    settlementMode: 'disposal_fee',
    unitPrice: 106,
    taxRate: 6,
    effectiveFrom: '2026-11-01',
    effectiveTo: '2026-11-30',
  });
  expect(disposalContractRes.status).toBe(201);
  const listRes = await f.admin.fetch(
    `/slag/source-prices?subjectId=${subjectId}`,
  );
  const listBody = await listRes.json();
  expect(
    listBody.data.items.find(
      (r: { sourceName: string }) => r.sourceName === 'East WTE Plant',
    ),
  ).toMatchObject({ unitPrice: '106.00', taxRate: '6.00' });

  // Record 10t disposal weighbill -> 1060.00 gross, 60.00 output VAT
  const wbDispRes = await post('/slag/weighbills', {
    subjectId,
    sourceName: 'East WTE Plant',
    settlementMode: 'disposal_fee',
    plateNo: '沪A66001',
    grossTons: 25,
    tareTons: 15,
    businessDate: '2026-11-10',
  });
  expect(wbDispRes.status).toBe(201);
  const wbDisp = (await wbDispRes.json()).data;
  expect(wbDisp).toMatchObject({
    pricingState: 'priced',
    amount: '1060.00',
    taxRate: '6.00',
    taxAmount: '60.00',
  });
  const dispPayable = await database.repository('finPayables').findOne({
    filter: { subjectId, sourceId: wbDisp.id },
  });
  expect(dispPayable).toMatchObject({
    direction: 'receivable',
    amount: '1060.00',
    taxRate: '6.00',
    taxAmount: '60.00',
  });

  // 2. Raw slag purchase contract with 13% VAT via pending -> reprice flow
  const wbPurRes = await post('/slag/weighbills', {
    subjectId,
    sourceName: 'West WTE Plant',
    settlementMode: 'purchase_cost',
    plateNo: '沪A66002',
    grossTons: 25,
    tareTons: 15,
    businessDate: '2026-11-12',
  });
  expect(wbPurRes.status).toBe(201);
  const wbPur = (await wbPurRes.json()).data;
  expect(wbPur.pricingState).toBe('pending');

  expect(
    (
      await post('/slag/source-prices', {
        subjectId,
        sourceName: 'West WTE Plant',
        settlementMode: 'purchase_cost',
        unitPrice: 113,
        taxRate: 13,
        effectiveFrom: '2026-11-01',
        effectiveTo: '2026-11-30',
      })
    ).status,
  ).toBe(201);

  const repriceRes = await post(`/slag/weighbills/${wbPur.id}/reprice`);
  expect(repriceRes.status).toBe(200);
  expect((await repriceRes.json()).data).toMatchObject({
    pricingState: 'priced',
    amount: '1130.00',
    taxRate: '13.00',
    taxAmount: '130.00',
  });
  const purPayable = await database.repository('finPayables').findOne({
    filter: { subjectId, sourceId: wbPur.id },
  });
  expect(purPayable).toMatchObject({
    direction: 'payable',
    amount: '1130.00',
    taxRate: '13.00',
    taxAmount: '130.00',
  });

  // 3. Generate period vouchers -> verify 3-line VAT split on both disposal_fee and raw_slag_purchase
  const genRes = await post('/finance/vouchers/generate', {
    subjectId,
    period,
  });
  expect(genRes.status).toBe(200);
  const vouchers = (await genRes.json()).data.items as {
    id: string;
    sourceType: string;
  }[];
  const dispVoucher = vouchers.find((v) => v.sourceType === 'disposal_fee')!;
  const dispLines = await database.repository('finVoucherLines').findMany({
    filter: { voucherId: dispVoucher.id },
    limit: 20,
  });
  expect(dispLines).toHaveLength(3);
  expect(dispLines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        accountCode: '1122.01',
        debitAmount: '1060.00',
      }),
      expect.objectContaining({
        accountCode: '6001.01',
        creditAmount: '1000.00',
      }),
      expect.objectContaining({
        accountCode: '2221.01.05',
        creditAmount: '60.00',
      }),
    ]),
  );

  const rawPurVoucher = vouchers.find(
    (v) => v.sourceType === 'raw_slag_purchase',
  )!;
  const rawPurLines = await database.repository('finVoucherLines').findMany({
    filter: { voucherId: rawPurVoucher.id },
    limit: 20,
  });
  expect(rawPurLines).toHaveLength(3);
  expect(rawPurLines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        accountCode: '1403.01',
        debitAmount: '1000.00',
      }),
      expect.objectContaining({
        accountCode: '2221.01.01',
        debitAmount: '130.00',
      }),
      expect.objectContaining({
        accountCode: '2202.01',
        creditAmount: '1130.00',
      }),
    ]),
  );

  // 4. PO VAT propagation in POST /finance/payables/sync-po
  const poId = randomUUID();
  const now = new Date();
  await database.repository('purchaseOrders').createOne({
    values: {
      id: poId,
      code: `PO-VAT-${poId.slice(0, 6)}`,
      subjectId,
      warehouseId: String(f.warehouse.id),
      partnerId: String(f.supplier.partnerId),
      currency: 'CNY',
      sourceChannel: 'manual',
      status: 'approved',
      revision: 1,
      lifecycleVersion: 1,
      contentVersion: 1,
      reviewRound: 0,
      statusChangedAt: now,
      occurredOn: '2026-11-15',
      reason: 'VAT test PO',
      notes: '',
      deliveryTerms: '',
      partnerSnapshot: {
        id: String(f.supplier.partnerId),
        name: 'Test Supplier',
      },
      totalAmount: '11300.00',
      taxRate: '13.00',
      nonce: randomUUID(),
      createdBy: f.applicant.user.id,
      updatedBy: f.applicant.user.id,
      createdAt: now,
      updatedAt: now,
    } as never,
  });
  const syncRes = await post('/finance/payables/sync-po', { subjectId });
  expect(syncRes.status).toBe(200);
  const poPayable = await database.repository('finPayables').findOne({
    filter: { subjectId, sourceType: 'purchase_order', sourceId: poId },
  });
  expect(poPayable).toMatchObject({
    amount: '11300.00',
    taxRate: '13.00',
    taxAmount: '1300.00',
  });

  // 5. Requisition purpose GL account CRUD + shortName in purposeCompanies
  await database.repository('orgSubjects').updateOne({
    filter: { id: subjectId },
    values: { shortName: '华东炉渣厂' },
  });
  const coRes = await f.admin.fetch(
    '/requisitions/purposeCompanies?page=1&pageSize=20',
  );
  expect(coRes.status).toBe(200);
  expect((await coRes.json()).data).toContainEqual(
    expect.objectContaining({ id: subjectId, shortName: '华东炉渣厂' }),
  );

  const purposeCreateRes = await post('/requisitions/purposes', {
    content: {
      subjectId,
      code: 'MAINT-GL',
      name: '产线维保领料',
      description: '产线设备维修备件领用',
      glAccountCode: '5101.01',
      glAccountName: '制造费用-设备维修费',
    },
    requestKey: randomUUID(),
  });
  expect(purposeCreateRes.status).toBe(201);
  const createdPurpose = (await purposeCreateRes.json()).data;
  expect(createdPurpose).toMatchObject({
    glAccountCode: '5101.01',
    glAccountName: '制造费用-设备维修费',
  });
  const purposePatchRes = await post(
    `/requisitions/purposes/${createdPurpose.id}`,
    {
      content: {
        subjectId,
        code: 'MAINT-GL',
        name: '产线维保领料',
        description: '产线设备维修备件领用',
        glAccountCode: '5101.02',
        glAccountName: '制造费用-生产药剂与辅料',
      },
      version: createdPurpose.revision,
      lifecycleVersion: createdPurpose.lifecycleVersion,
      reason: '调整默认核算费用科目',
      requestKey: randomUUID(),
    },
    'PATCH',
  );
  expect(purposePatchRes.status).toBe(200);
  const updatedPurpose = (await purposePatchRes.json()).data;
  expect(updatedPurpose).toMatchObject({
    glAccountCode: '5101.02',
    glAccountName: '制造费用-生产药剂与辅料',
    revision: createdPurpose.revision,
  });
});
