// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { fixture, send, mutation } from '../helpers/purchase-requests.js';
import { executionFixture as setup } from '../helpers/execution.js';
import { executionRecordsToken } from '../../server/providers/execution.js';
import {
  executionColumns,
  executionReferences,
  executionSourceReferences,
} from '../../server/providers/execution-resources.js';
import type { MaterialPolicies } from '../../server/providers/material-service.js';
import {
  apiDocsToken,
  findUndeclaredApiRoutes,
  findApiDocumentSchemaProblems,
} from '@nocobase/app-server/router';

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

test('quantity APIs authenticate before parsing and deny unrelated module grants; every route is documented', async ({
  testApp,
  database,
  request,
}) => {
  for (const path of [
    '/sales/customers',
    '/sales/orders',
    '/procurement/orders',
    '/warehouse/settings',
    '/sales/customerRoles',
  ])
    expect((await request(path)).status).toBe(401);
  const f = await fixture(testApp, database);
  expect(
    (await f.applicant.session.fetch('/procurement/orders?subjectId=' + f.a.id))
      .status,
  ).toBe(403);
  expect(
    (await send(f.applicant.session, '/sales/customerRoles', {})).status,
  ).toBe(403);
  const docs = await testApp.application.container
    .resolve(apiDocsToken)
    .getDocument();
  expect(findUndeclaredApiRoutes(testApp.application)).toEqual([]);
  expect(findApiDocumentSchemaProblems(docs)).toEqual([]);
  expect(
    docs.paths?.['/api/sales/customerIdentities/{id}/applicability/deactivate']
      ?.post?.operationId,
  ).toBe('deactivateSalesCustomerRole');
});

test('one shared identity has independent supplier/customer roles, scope, company notes and global status', async ({
  testApp,
  database,
}) => {
  const f = await setup(testApp, database),
    input = {
      subjectId: f.a.id,
      partnerId: f.supplier.partnerId,
      notes: 'Customer notes',
      requestKey: randomUUID(),
    },
    created = await send(f.admin, '/sales/customerRoles', input);
  expect(created.status).toBe(201);
  const customer = (await created.json()).data;
  expect(customer).toMatchObject({
    partnerId: f.supplier.partnerId,
    partnerRole: 'customer',
    notes: 'Customer notes',
  });
  const candidates = await f.admin.fetch(
      `/sales/customerRoles?q=${encodeURIComponent(f.supplier.identity.code)}`,
    ),
    candidate = (await candidates.json()).data[0];
  expect(candidates.status).toBe(200);
  expect(candidate).toMatchObject({
    id: f.supplier.partnerId,
    available: false,
  });
  expect(Object.keys(candidate).sort()).toEqual([
    'available',
    'code',
    'id',
    'name',
  ]);
  expect((await send(f.admin, '/sales/customerRoles', input)).status).toBe(201);
  expect(
    await database
      .repository('businessPartners')
      .count({ filter: { id: String(f.supplier.partnerId) } }),
  ).toBe(1);
  expect(
    await database
      .repository('partnerRolePolicies')
      .count({ filter: { partnerId: String(f.supplier.partnerId) } }),
  ).toBe(2);
  const policy = (
    await (
      await f.admin.fetch(
        `/sales/customerIdentities/${f.supplier.partnerId}/applicability`,
      )
    ).json()
  ).data;
  const stopped = await send(
    f.admin,
    `/sales/customerIdentities/${f.supplier.partnerId}/applicability/deactivate`,
    {
      version: policy.revision,
      requestKey: randomUUID(),
      reason: 'Suspend customer role only',
    },
  );
  expect(stopped.status).toBe(200);
  const suppliers = await f.admin.fetch(
      `/procurement/supplierOptions?subjectId=${f.a.id}`,
    ),
    customers = await f.admin.fetch(
      `/sales/customerOptions?subjectId=${f.a.id}`,
    );
  expect(
    (await suppliers.json()).data.some(
      (row: { partnerId: string }) => row.partnerId === f.supplier.partnerId,
    ),
  ).toBe(true);
  expect(
    (await customers.json()).data.some(
      (row: { partnerId: string }) => row.partnerId === f.supplier.partnerId,
    ),
  ).toBe(false);
  expect(
    (
      await (
        await f.admin.fetch(`/procurement/suppliers/${f.supplier.id}`)
      ).json()
    ).data.notes,
  ).toBe('Supplier notes');
});

test('approved purchase demand splits into bounded orders; frozen independent review and explicit version conflicts preserve exact allocations', async ({
  testApp,
  database,
}) => {
  const f = await setup(testApp, database),
    base = '/procurement/orders';
  await f.grant(f.applicant.user.id, 'procurement.orders', [
    'read',
    'create',
    'update',
    'submit',
    'review',
    'withdraw',
    'revise',
    'cancel',
    'copy',
    'closeRemainder',
  ]);
  await f.grant(f.reviewer.user.id, 'procurement.orders', ['read', 'review']);
  await f.saveRules();
  const requestContent = {
    ...f.m.content,
    suggestedSupplierId: null,
    lines: f.m.content.lines.map((line) => ({
      ...line,
      supplierId: f.supplier.partnerId,
    })),
  };
  let demand = await f.draft(requestContent);
  demand = await f.fire(demand, 'submit');
  demand = await f.fire(demand, 'approve', f.reviewer.session);
  const options = await f.applicant.session.fetch(
    `${base}/requestOptions?subjectId=${f.a.id}&requestId=${demand.id}`,
  );
  expect(options.status).toBe(200);
  expect((await options.json()).data[0]).toMatchObject({
    requestId: demand.id,
    suggestedSupplierId: f.supplier.partnerId,
    neededOn: requestContent.neededOn,
  });
  const linesFor = async (id: string) =>
    f.applicant.session.fetch(
      `${base}/requestOptions?subjectId=${f.a.id}&requestId=${demand.id}&requestLineIds=${id}`,
    );
  expect(
    (await (await linesFor(demand.lines[0].id)).json()).data.map(
      (l: { id: string }) => l.id,
    ),
  ).toEqual([demand.lines[0].id]);
  expect((await (await linesFor(randomUUID())).json()).data).toEqual([]);
  expect((await linesFor('bad-id')).status).toBe(400);
  await f.orderRules('purchaseOrders');
  const content = (quantity: string) => {
    const value = f.orderContent(quantity);
    value.demandMode = 'request';
    value.temporaryReason = null;
    value.lines[0].allocations = [
      {
        requestId: demand.id,
        requestLineId: demand.lines[0].id,
        requestVersionId: demand.approvedVersionId,
        baseQuantity: quantity,
      },
    ];
    return value;
  };
  const input = { content: content('10'), requestKey: randomUUID() };
  input.content.lines[0].unitPrice = '19.90345678';
  input.content.sourceRef = 'PR-2026-001';
  input.content.sourceDoc = 'Split from approved demand';
  input.content.period = '2026-11';
  const created = await send(f.applicant.session, base, input);
  expect(created.status).toBe(201);
  let order = (await created.json()).data;
  expect(order.lines[0]).toMatchObject({
    quantity: '10',
    baseQuantity: '10',
    fulfilledQuantity: '0',
  });
  expect(order.sourceRef).toBe('PR-2026-001');
  expect(order.sourceDoc).toBe('Split from approved demand');
  expect(order.period).toBe('2026-11');
  const badPeriod = content('1');
  badPeriod.period = '2026/11';
  expect(
    (
      await send(f.applicant.session, base, {
        content: badPeriod,
        requestKey: randomUUID(),
      })
    ).status,
  ).toBe(400);
  expect((await send(f.applicant.session, base, input)).status).toBe(201);
  expect(
    (
      await send(f.applicant.session, base, {
        content: content('14'),
        requestKey: randomUUID(),
      })
    ).status,
  ).toBe(201);
  const excess = await send(f.applicant.session, base, {
    content: content('1'),
    requestKey: randomUUID(),
  });
  expect(excess.status).toBe(400);
  expect((await excess.json()).error.reason).toBe(
    'STOCK_SOURCE_REMAINING_EXCEEDED',
  );
  const lookup = async (
    partnerId = f.supplier.partnerId,
    currency = 'CNY',
    unitId = String(f.m.each.id),
  ) => {
    const q = new URLSearchParams({
      subjectId: f.a.id,
      partnerId,
      currency,
      unitId,
      skuId: input.content.lines[0].selection.skuId,
    });
    const res = await f.applicant.session.fetch(base + '/last-price?' + q);
    expect(res.status).toBe(200);
    return (await res.json()).data;
  };
  expect(await lookup()).toBeNull();
  const beforeSubmit = { ...order };
  order = await f.orderFire(base, order, 'submit');
  const recovery = await f.admin.fetch(`${base}/${order.id}/capabilities`);
  expect((await recovery.json()).data.actions.reassign).toMatchObject({
    visible: true,
    enabled: false,
    reason: 'STOCK_REVIEWERS_STILL_AVAILABLE',
  });
  const self = await send(
    f.applicant.session,
    `${base}/${order.id}/approve`,
    mutation(order),
  );
  expect(self.status).toBe(403);
  await f.orderRules('purchaseOrders', [f.agent.user.id], 1);
  order = await f.orderFire(base, order, 'approve', f.reviewer.session);
  expect(order.status).toBe('approved');
  expect(await lookup()).toMatchObject({
    unitPrice: '19.90345678',
    matchedPartner: true,
  });
  expect(await lookup(randomUUID())).toBeNull();
  expect(await lookup(undefined, 'USD')).toBeNull();
  expect(await lookup(undefined, undefined, randomUUID())).toBeNull();
  const versions = (
    await (
      await f.applicant.session.fetch(`${base}/${order.id}/versions`)
    ).json()
  ).data;
  expect(versions[0].payload.lines[0].baseQuantity).toBe('10');
  const records = testApp.application.container.resolve(executionRecordsToken),
    p: MaterialPolicies = Object.fromEntries(
      Object.keys({
        ...executionReferences,
        ...executionSourceReferences,
        ...executionColumns,
      }).map((name) => [
        name,
        { read: true, create: false, update: false, delete: false },
      ]),
    );
  p.purchaseOrderLines = {
    ...p.purchaseOrderLines,
    read: {
      scope: true,
      fields: executionColumns.purchaseOrderLines.filter(
        (field) => field !== 'unitPrice',
      ),
    },
  };
  const publicView = await records.view(
    database.connection(),
    'purchaseOrders',
    order.id,
    p,
  );
  expect(JSON.stringify(publicView)).not.toContain('19.90345678');
  const maskedVersions = await records.versions(
    'purchaseOrders',
    order.id,
    { page: 1, pageSize: 20 },
    p,
  );
  expect(JSON.stringify(maskedVersions)).not.toContain('19.90345678');
  const context = (
    publicView.review as {
      tasks: {
        parameterSnapshot: {
          values: { reviewerSelections: { referenceId: string }[] };
        };
      }[];
    }
  ).tasks[0];
  expect(
    context.parameterSnapshot.values.reviewerSelections[0].referenceId,
  ).toBe(f.reviewer.user.id);
  await expect(
    database.repository('executionVersions').updateOne({
      filter: { id: versions[0].id },
      values: { payload: { changed: true } },
    }),
  ).rejects.toThrow();
  expect(
    (
      await send(
        f.applicant.session,
        `${base}/${order.id}`,
        { ...mutation(beforeSubmit), content: input.content },
        'PATCH',
      )
    ).status,
  ).toBe(409);
  expect(
    await database
      .repository('purchaseAllocations')
      .count({ filter: { orderId: order.id, status: 'active' } }),
  ).toBe(1);
  expect(
    await database
      .repository('stockPostings')
      .count({ filter: { subjectId: String(f.a.id) } }),
  ).toBe(0);
});

async function requestOrder(...args: Parameters<typeof setup>) {
  const f = await setup(...args);
  await f.saveRules();
  let demand = await f.draft(f.m.content);
  demand = await f.fire(demand, 'submit');
  demand = await f.fire(demand, 'approve', f.reviewer.session);
  const content = f.orderContent('10');
  content.demandMode = 'request';
  content.temporaryReason = null;
  content.lines[0].allocations = [
    {
      requestId: demand.id,
      requestLineId: demand.lines[0].id,
      requestVersionId: demand.approvedVersionId,
      baseQuantity: '10',
    },
  ];
  return { f, demand, content };
}

test('active allocations block request cancellation through revision and resubmission until the order releases them', async ({
  testApp,
  database,
}) => {
  const {
    f,
    demand: approved,
    content,
  } = await requestOrder(testApp, database);
  let demand = approved;
  const base = '/procurement/orders';
  const order = await f.create(base, { content, requestKey: randomUUID() });
  const path = `/procurement/requests/${demand.id}`;
  const caps = async () => {
    const response = await f.applicant.session.fetch(`${path}/capabilities`);
    expect(response.status).toBe(200);
    return (await response.json()).data.actions;
  };
  const blocked = async (status: string) => {
    expect((await caps()).cancel).toMatchObject({
      visible: true,
      enabled: false,
      reason: 'PURCHASE_ALREADY_ORDERED',
    });
    const response = await send(
      f.applicant.session,
      `${path}/cancel`,
      mutation(demand),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error.reason).toBe(
      'PURCHASE_ALREADY_ORDERED',
    );
    expect(
      await database
        .repository('purchaseRequests')
        .findOne({ filter: { id: demand.id } }),
    ).toMatchObject({
      status,
      revision: demand.revision,
      lifecycleVersion: demand.lifecycleVersion,
    });
  };
  await blocked('approved');
  expect((await caps()).revise.enabled).toBe(true);
  demand = await f.fire(demand, 'revise');
  await blocked('draft');
  demand = await f.fire(demand, 'submit');
  await blocked('pending');
  expect(
    await database.repository('supplyChainReviewTasks').count({
      filter: { requestId: demand.id, status: 'pending' },
    }),
  ).toBe(1);
  await f.orderFire(base, order, 'cancel', f.admin);
  expect((await caps()).cancel).toMatchObject({ visible: true, enabled: true });
  expect((await f.fire(demand, 'cancel')).status).toBe('cancelled');
});

test('ordering and cancelling the same purchase demand cannot both commit', async ({
  testApp,
  database,
}) => {
  const { f, demand, content } = await requestOrder(testApp, database);
  const [order, cancel] = await Promise.all([
    send(f.admin, '/procurement/orders', { content, requestKey: randomUUID() }),
    send(
      f.applicant.session,
      `/procurement/requests/${demand.id}/cancel`,
      mutation(demand),
    ),
  ]);
  const ordered = order.status === 201;
  expect([order.status, cancel.status]).toEqual(
    ordered ? [201, 400] : [400, 200],
  );
  expect((await (ordered ? cancel : order).json()).error.reason).toBe(
    ordered ? 'PURCHASE_ALREADY_ORDERED' : 'STOCK_SOURCE_CHANGED',
  );
  expect(
    await database.repository('purchaseAllocations').count({
      filter: { requestId: demand.id, status: 'active' },
    }),
  ).toBe(ordered ? 1 : 0);
  expect(
    await database
      .repository('purchaseRequests')
      .findOne({ filter: { id: demand.id } }),
  ).toMatchObject({ status: ordered ? 'approved' : 'cancelled' });
});

test('a failure after order lines and allocations rolls back the entire creation and request key', async ({
  testApp,
  database,
}) => {
  const f = await setup(testApp, database),
    records = testApp.application.container.resolve(executionRecordsToken),
    spy = vi
      .spyOn(records, 'audit')
      .mockRejectedValueOnce(new Error('Injected order audit failure')),
    input = { content: f.orderContent(), requestKey: randomUUID() },
    result = await send(f.admin, '/procurement/orders', input);
  expect(result.status).toBe(500);
  spy.mockRestore();
  expect(
    await database
      .repository('purchaseOrders')
      .count({ filter: { subjectId: String(f.a.id) } }),
  ).toBe(0);
  expect(
    await database
      .repository('purchaseOrderLines')
      .count({ filter: { subjectId: String(f.a.id) } }),
  ).toBe(0);
  expect(
    await database.repository('executionActionRequests').count({
      filter: { actorId: f.admin.user.id, requestKey: input.requestKey },
    }),
  ).toBe(0);
  expect((await send(f.admin, '/procurement/orders', input)).status).toBe(201);
});

test('draft order updates persist source reference edits and allow clearing them', async ({
  testApp,
  database,
}) => {
  const f = await setup(testApp, database),
    base = '/procurement/orders';
  await f.grant(f.applicant.user.id, 'procurement.orders', [
    'read',
    'create',
    'update',
  ]);
  await f.orderRules('purchaseOrders');
  const baseContent = f.orderContent('10'),
    content = {
      ...baseContent,
      sourceRef: 'PR-2026-001',
      sourceDoc: 'Original source document',
      period: '2026-11',
    };
  const created = await send(f.applicant.session, base, {
    content,
    requestKey: randomUUID(),
  });
  expect(created.status).toBe(201);
  let order = (await created.json()).data;
  expect(order.sourceRef).toBe('PR-2026-001');
  expect(order.sourceDoc).toBe('Original source document');
  expect(order.period).toBe('2026-11');
  const patched = await send(
    f.applicant.session,
    `${base}/${order.id}`,
    {
      ...mutation(order),
      content: {
        ...content,
        sourceRef: 'PR-2026-002',
        sourceDoc: 'Edited source document',
        period: '2026-12',
      },
    },
    'PATCH',
  );
  expect(patched.status).toBe(200);
  order = (await patched.json()).data;
  expect(order.sourceRef).toBe('PR-2026-002');
  expect(order.sourceDoc).toBe('Edited source document');
  expect(order.period).toBe('2026-12');
  expect(
    await database
      .repository('purchaseOrders')
      .findOne({ filter: { id: order.id } }),
  ).toMatchObject({
    sourceRef: 'PR-2026-002',
    sourceDoc: 'Edited source document',
    period: '2026-12',
  });
  const cleared = await send(
    f.applicant.session,
    `${base}/${order.id}`,
    {
      ...mutation(order),
      content: { ...content, sourceRef: null, sourceDoc: null, period: null },
    },
    'PATCH',
  );
  expect(cleared.status).toBe(200);
  order = (await cleared.json()).data;
  expect(order.sourceRef).toBeNull();
  expect(order.sourceDoc).toBeNull();
  expect(order.period).toBeNull();
  expect(
    await database
      .repository('purchaseOrders')
      .findOne({ filter: { id: order.id } }),
  ).toMatchObject({ sourceRef: null, sourceDoc: null, period: null });
});
