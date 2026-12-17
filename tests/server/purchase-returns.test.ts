// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { executionFixture } from '../helpers/execution.js';
import { mutation, send } from '../helpers/purchase-requests.js';

vi.setConfig({ testTimeout: 210000 });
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

test('reconciles actual posted returns against the right AP once, leaves vouchers under review', async ({
  testApp,
  database,
  request,
}) => {
  const f = await executionFixture(testApp, database);
  const subjectId = f.a.id,
    path = '/finance/purchaseReturns',
    date = '2026-10-19';
  expect((await request(path)).status).toBe(401);
  expect((await f.applicant.session.fetch(path)).status).toBe(403);
  expect((await send(f.applicant.session, path, {})).status).toBe(403);
  const ok = async (route: string, body: unknown, session = f.admin) => {
    const res = await send(session, route, body),
      data = await res.json();
    expect(res.status, route + ' ' + JSON.stringify(data.error)).toBe(200);
    return data.data;
  };
  const get = async (route: string) => {
    const res = await f.admin.fetch(route + '?subjectId=' + subjectId);
    const body = await res.json();
    expect(res.status, route + ' ' + JSON.stringify(body.error)).toBe(200);
    return body.data;
  };
  await f.grant(f.reviewer.user.id, 'procurement.orders', ['read', 'review']);
  await f.grant(f.reviewer.user.id, 'warehouse.documents', ['read', 'review']);
  await f.saveRules();
  await f.orderRules('purchaseOrders');
  const warehouse = '/warehouse/documents';
  const postStock = async (content: Record<string, unknown>) => {
    const doc = await f.create(warehouse, {
      content: {
        subjectId,
        warehouseId: f.warehouse.id,
        occurredOn: date,
        reason: 'Isolated supplier return',
        notes: '',
        ...content,
      },
      requestKey: randomUUID(),
    });
    await ok(warehouse + '/' + doc.id + '/post', mutation(doc));
    return doc;
  };
  const order = async (paid: number, partnerId?: string) => {
    const demand = {
      ...f.m.content,
      lines: [{ ...f.m.content.lines[0], id: randomUUID() }],
    };
    let source = await f.fire(await f.draft(demand), 'submit');
    source = await f.fire(source, 'approve', f.reviewer.session);
    const content = f.orderContent('10');
    content.demandMode = 'request';
    if (partnerId) content.partnerId = partnerId;
    content.lines[0].unitPrice = '1200';
    content.lines[0].allocations = [
      {
        requestId: source.id,
        requestLineId: source.lines[0].id,
        requestVersionId: source.approvedVersionId,
        baseQuantity: '10',
      },
    ];
    const orders = '/procurement/orders';
    let po = await f.create(orders, {
      content: { ...content, temporaryReason: null },
      requestKey: randomUUID(),
    });
    po = await ok(orders + '/' + po.id + '/submit', mutation(po));
    po = await ok(
      orders + '/' + po.id + '/approve',
      mutation(po),
      f.reviewer.session,
    );
    const receipt = await postStock({
      kind: 'purchaseReceipt',
      purchaseOrderId: po.id,
      lines: [
        {
          id: randomUUID(),
          purchaseOrderLineId: content.lines[0].id,
          quantity: '10',
          rejectedQuantity: '0',
          quality: 'qualified',
          notes: '',
        },
      ],
    });
    expect((await ok('/finance/payables/sync-po', { subjectId })).created).toBe(
      1,
    );
    const ap = await database
      .repository('finPayables')
      .findOne({ filter: { subjectId, sourceId: po.id } });
    expect(ap?.amount).toBe('12000.00');
    if (paid)
      await ok('/finance/payables/' + ap!.id + '/settle', {
        amount: paid,
        settledAt: date,
        notes: 'SIM-PAID',
      });
    const returnItem = (replacement = false) =>
      postStock({
        kind: 'purchaseReturn',
        originalDocumentId: receipt.id,
        lines: [
          {
            id: randomUUID(),
            originalLineId: receipt.lines[0].id,
            quantity: '1',
            quality: 'qualified',
            replenishmentRequested: replacement,
            notes: '',
          },
        ],
      });
    return { payableId: ap!.id, returnItem };
  };
  const paid = await order(12000);
  const doc = await paid.returnItem();
  const list = async () => (await get(path)).items;
  const first = (await list())[0];
  expect(first).toMatchObject({
    id: doc.id,
    issue: '',
    total: '1200.00',
    due: '1200.00',
    reduce: '0.00',
    voucherStatus: 'pending_review',
  });
  expect((await ok('/finance/payables/sync-po', { subjectId })).created).toBe(
    0,
  );
  const body = {
    subjectId,
    returnId: doc.id,
    payableId: paid.payableId,
    method: 'refund',
    amount: '500.00',
    evidence: 'SIM-001',
    businessDate: date,
  };
  const refused = async (patch: Record<string, unknown>, status = 409) => {
    const res = await send(f.admin, path, { ...body, ...patch });
    expect(res.status, JSON.stringify(await res.json())).toBe(status);
  };
  await refused({ amount: '0.001' }, 400);
  await refused({ evidence: '  ' }, 400);
  await refused({ amount: '1200.01' });
  await refused({ subjectId: f.b.id });
  await refused({ returnId: randomUUID() });
  await refused({ payableId: randomUUID() });
  await refused({ businessDate: '2026-10-01' });
  await refused({ businessDate: '2999-01-01' });
  const posting = await database
    .repository('stockPostings')
    .findOne({ filter: { documentId: doc.id } });
  const saved = await ok(path, body);
  expect(
    await ok(path, { ...body, evidence: 'sim-001', amount: '500' }),
  ).toEqual({ id: saved.id, replayed: true });
  await refused({ amount: '400' });
  await refused({ amount: '700.01', evidence: 'SIM-002' });
  expect((await list())[0]).toMatchObject({ handled: '500.00', due: '700.00' });
  const inverse = await f.create(warehouse, {
    content: {
      subjectId,
      warehouseId: f.warehouse.id,
      occurredOn: date,
      reason: 'Test blocked reversal',
      notes: '',
      kind: 'reversal',
      originalDocumentId: doc.id,
      originalPostingId: posting!.id,
      evidence: 'SIM-VOID',
    },
    requestKey: randomUUID(),
  });
  expect(
    (
      await send(
        f.admin,
        warehouse + '/' + inverse.id + '/post',
        mutation(inverse),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await send(f.admin, '/finance/payables/' + paid.payableId + '/reverse', {
        reason: 'SIM-VOID',
      })
    ).status,
  ).toBe(409);
  const unpaid = await order(0);
  const unrelated = await f.create('/procurement/suppliers', {
    subjectId,
    code: 'SIM-' + randomUUID(),
    name: 'Different supplier',
    notes: '',
    requestKey: randomUUID(),
  });
  const wrong = await order(0, unrelated.partnerId);
  await refused({
    method: 'offset',
    evidence: 'SIM-CREDIT',
    targetId: wrong.payableId,
  });
  await ok(path, {
    ...body,
    method: 'offset',
    amount: '700',
    evidence: 'SIM-CREDIT',
    targetId: unpaid.payableId,
  });
  expect((await list())[0]).toMatchObject({ handled: '1200.00', due: '0.00' });
  const returned = await unpaid.returnItem();
  const reduce = {
    ...body,
    returnId: returned.id,
    payableId: unpaid.payableId,
    amount: '1200.00',
    evidence: 'SIM-REDUCE',
  };
  await refused(reduce);
  expect(
    (
      await send(f.admin, '/finance/payables/' + unpaid.payableId + '/settle', {
        amount: 11300,
        settledAt: date,
      })
    ).status,
  ).toBe(409);
  await ok(path, { ...reduce, method: 'reduce' });
  const apList = async () =>
    (await get('/finance/payables')).items.find(
      (p: { id: string }) => p.id === unpaid.payableId,
    );
  expect(await apList()).toMatchObject({
    grossAmount: '12000.00',
    amount: '10100.00',
    paidAmount: '0.00',
    returnCredit: '1900.00',
  });
  expect((await get('/finance/summary')).payableOutstanding).toBe(22100);
  expect((await get('/finance/summary')).totalCost).toBe(33600);
  const analytics = await get('/finance/analytics');
  expect(analytics.companyConsolidation[0]).toMatchObject({
    cost: 33600,
    outstandingAp: 22100,
  });
  expect(
    (
      await send(f.admin, '/finance/payables/' + unpaid.payableId + '/settle', {
        amount: 10100.01,
        settledAt: date,
      })
    ).status,
  ).toBe(400);
  await ok('/finance/payables/' + unpaid.payableId + '/settle', {
    amount: 10100,
    settledAt: date,
  });
  expect(await apList()).toMatchObject({
    status: 'paid',
    paidAmount: '10100.00',
  });
  const replacement = await wrong.returnItem(true);
  expect((await list())[0]).toMatchObject({
    id: replacement.id,
    issue: 'replacement',
  });
  await refused({
    returnId: replacement.id,
    payableId: wrong.payableId,
    method: 'reduce',
    evidence: 'SIM-REPLACE',
  });
  expect(
    await database
      .repository('finAuditLogs')
      .count({ filter: { subjectId, action: 'purchase_return' } }),
  ).toBe(3);
  // Partly paid order: exhaust the remaining AP before accepting a refund.
  await ok('/finance/payables/' + wrong.payableId + '/settle', {
    amount: 11500,
    settledAt: date,
  });
  const partial = await wrong.returnItem();
  const half = {
    ...body,
    returnId: partial.id,
    payableId: wrong.payableId,
    amount: '500.00',
    evidence: 'SIM-PART-1',
  };
  await refused(half);
  await refused({ ...half, method: 'reduce', amount: '500.01' });
  await ok(path, { ...half, method: 'reduce' });
  expect(
    (await list()).find((r: { id: string }) => r.id === partial.id),
  ).toMatchObject({ reduce: '0.00', due: '700.00' });
  const final = { ...half, amount: '700', evidence: 'SIM-PART-2' };
  const attempts = await Promise.all([
    send(f.admin, path, final),
    send(f.admin, path, final),
  ]);
  const results = await Promise.all(
    attempts.map(async (r) => (await r.json()).data),
  );
  expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
  expect(results[0].id).toBe(results[1].id);
  expect(
    await database
      .repository('finPurchaseReturns')
      .count({ filter: { subjectId } }),
  ).toBe(5);
  const period = '2026-10';
  await ok('/finance/vouchers/generate', { subjectId, period });
  const vouchers = (await get('/finance/vouchers')).items;
  expect(vouchers.every((v: { status: string }) => v.status === 'draft')).toBe(
    true,
  );
  expect(vouchers.map((v: { sourceType: string }) => v.sourceType)).toEqual([
    'purchase_payable',
  ]);
  const visible = await f.admin.fetch(
    '/finance/vouchers?subjectId=' + subjectId + '&period=' + period,
  );
  expect((await visible.json()).data.returnReviewCount).toBe(4);
  await ok('/finance/periods/close', { subjectId, period });
  await refused({ evidence: 'SIM-CLOSED' });
  expect(await ok(path, body)).toEqual({ id: saved.id, replayed: true });
});
