// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { executionFixture } from '../helpers/execution.js';
import { mutation, send } from '../helpers/purchase-requests.js';
import { SalesLedgerService } from '../../server/providers/sales-ledger-service.js';
import {
  blankDraft,
  computeTaxBreakdown,
  executionPages,
  formatSourceReason,
  requestContent,
  sourcePrimaryParty,
  validateDraft,
  type Draft,
  type Source,
} from '../../client/pages/execution/model.js';

vi.setConfig({ testTimeout: 90_000 });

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

it('formats warehouse source party, reason, VAT breakdown, and validates PO taxRate & initial unitPrice', () => {
  const poSource: Source = {
    id: 'src-1',
    code: 'PO-20261226-0001',
    counterpartyName: '华能钢渣供应',
    occurredOn: '2026-12-26',
    lines: [
      {
        id: 'l1',
        remainingQuantity: '50',
        materialSnapshot: { name: '钢渣粉', baseUnitName: '吨' },
      },
    ],
  };
  expect(sourcePrimaryParty(poSource)).toBe('华能钢渣供应');
  expect(formatSourceReason('采购入库', poSource)).toBe(
    '采购入库 · 华能钢渣供应 · PO-20261226-0001（钢渣粉）',
  );

  const issueSource: Source = {
    id: 'src-2',
    code: 'IR-20261226-0002',
    applicantName: '张三',
    recipientName: '李四',
    lines: [],
  };
  expect(sourcePrimaryParty(issueSource)).toBe('张三 / 李四');
  expect(formatSourceReason('领用出库', issueSource)).toBe(
    '领用出库 · 张三 / 李四 · IR-20261226-0002',
  );

  const transferSource: Source = {
    id: 'src-3',
    code: 'TR-20261226-0003',
    warehouseName: '一厂仓库',
    destinationWarehouseName: '二厂仓库',
    lines: [],
  };
  expect(sourcePrimaryParty(transferSource)).toBe('一厂仓库 → 二厂仓库');

  expect(computeTaxBreakdown(1130, '13')).toEqual({
    rate: 13,
    gross: 1130,
    net: 1000,
    tax: 130,
  });
  expect(computeTaxBreakdown(500, '0')).toEqual({
    rate: 0,
    gross: 500,
    net: 500,
    tax: 0,
  });
  expect(computeTaxBreakdown(500, null)).toBeNull();

  const poPage = executionPages.find((p) => p.kind === 'purchaseOrders')!;
  const inboundPage = executionPages.find((p) => p.kind === 'inbounds')!;

  const poDraft: Draft = {
    ...blankDraft('sub-1', '2026-12-26'),
    warehouseId: 'wh-1',
    partnerId: 'p-1',
    currency: 'CNY',
    taxRate: '13',
    demandMode: 'temporary',
    temporaryReason: '紧急采购补货说明',
    lines: [
      {
        id: 'line-1',
        selection: {
          kind: 'known',
          subjectId: 'sub-1',
          skuId: 'sku-1',
          unitId: 'unit-1',
          quantity: '10',
        },
        unitPrice: '113',
        notes: '',
      },
    ],
  };

  expect(validateDraft(poPage, poDraft)).toEqual({});
  expect(requestContent(poPage, poDraft).taxRate).toBe('13');
  expect(
    validateDraft(poPage, {
      ...poDraft,
      taxRate: '65',
    }),
  ).toMatchObject({ taxRate: 'taxRateInvalid' });

  const initialDraft: Draft = {
    ...blankDraft('sub-1', '2026-12-26'),
    kind: 'initial',
    warehouseId: 'wh-1',
    reason: '期初建账',
    initializationReference: 'INIT-2026-01',
    lines: [
      {
        id: 'line-init',
        selection: {
          kind: 'known',
          subjectId: 'sub-1',
          skuId: 'sku-1',
          unitId: 'unit-1',
          quantity: '25',
        },
        quality: 'qualified',
        unitPrice: '48.5',
        notes: '',
      },
    ],
  };
  expect(validateDraft(inboundPage, initialDraft)).toEqual({});
  const initialPayload = requestContent(inboundPage, initialDraft);
  expect(
    (initialPayload.lines as Array<{ unitPrice?: string | null }>)[0]
      ?.unitPrice,
  ).toBe('48.5');
  expect(
    validateDraft(inboundPage, {
      ...initialDraft,
      lines: [{ ...initialDraft.lines[0]!, unitPrice: '-5' }],
    }),
  ).toMatchObject({ 'line-line-init-unitPrice': 'quantityInvalid' });
});

it('resolves active customer price accurately when PostgreSQL returns a UTC+8 midnight Date object', async () => {
  // 2026-12-26 00:00:00+08:00 is 2026-12-25T16:00:00.000Z in UTC.
  // Before the timezone fix, .toISOString().slice(0, 10) shifted this back to 2026-12-25.
  const pgMidnightAsiaShanghai = new Date('2026-12-25T16:00:00.000Z');
  const fakeRepo = {
    withPolicy() {
      return this;
    },
    exists: async () => true,
    findOne: async () => ({ id: 'sub-1', status: 'active' }),
    findMany: async () => [
      {
        id: 'pl-1',
        subjectId: 'sub-1',
        customerId: 'cust-1',
        skuId: 'sku-1',
        unitId: 'unit-1',
        unitPrice: '320.00',
        currency: 'CNY',
        effectiveFrom: pgMidnightAsiaShanghai,
        effectiveTo: pgMidnightAsiaShanghai,
        status: 'active',
      },
    ],
  };
  const fakeDb = {
    connection: () => ({
      repository: () => fakeRepo,
    }),
  } as unknown as ConstructorParameters<typeof SalesLedgerService>[0];

  const policies = {
    orgSubjects: { read: true },
    salesPriceLists: { read: true },
  };
  const service = new SalesLedgerService(fakeDb, 'Asia/Shanghai');
  const exactDay = await service.resolveActivePrice(
    {
      subjectId: 'sub-1',
      customerId: 'cust-1',
      skuId: 'sku-1',
      date: '2026-12-26',
    },
    policies,
  );
  expect(exactDay?.unitPrice).toBe('320.00');

  // Must NOT match the day before!
  const previousDay = await service.resolveActivePrice(
    {
      subjectId: 'sub-1',
      customerId: 'cust-1',
      skuId: 'sku-1',
      date: '2026-12-25',
    },
    policies,
  );
  expect(previousDay).toBeNull();
});

test('generates short sequential codes, persists PO taxRate & initial unitPrice, filters exhausted warehouse sources, and enforces initial review policy when configured', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  for (const resource of [
    'procurement.orders',
    'sales.orders',
    'warehouse.documents',
  ])
    await f.grant(f.reviewer.user.id, resource, ['read', 'review']);
  await f.orderRules('purchaseOrders');
  await f.orderRules('salesOrders');

  // 1. Short sequential PO codes & PO taxRate persistence
  const po1 = await f.create('/procurement/orders', {
    content: {
      ...f.orderContent('10'),
      taxRate: '13',
      lines: [{ ...f.line('10'), unitPrice: '113' }],
    },
    requestKey: randomUUID(),
  });
  expect(po1.code).toMatch(/^PO-\d{8}-0001$/u);
  expect(po1.taxRate).toBe('13');

  const po2 = await f.create('/procurement/orders', {
    content: {
      ...f.orderContent('5'),
      taxRate: '9',
      lines: [{ ...f.line('5'), unitPrice: '109' }],
    },
    requestKey: randomUUID(),
  });
  expect(po2.code).toMatch(/^PO-\d{8}-0002$/u);
  expect(po2.taxRate).toBe('9');

  // Edit taxRate on draft PO1 before submitting
  const updatedPo1 = await send(
    f.admin,
    `/procurement/orders/${po1.id}`,
    {
      version: po1.revision,
      lifecycleVersion: po1.lifecycleVersion,
      requestKey: randomUUID(),
      reason: 'Update VAT rate',
      content: {
        ...f.orderContent('10'),
        taxRate: '6',
        lines: [{ ...f.line('10'), unitPrice: '106' }],
      },
    },
    'PATCH',
  );
  expect(updatedPo1.status).toBe(200);
  const po1Edited = (await updatedPo1.json()).data;
  expect(po1Edited.taxRate).toBe('6');

  // Submit & approve PO1
  const po1Submitted = await f.orderFire(
    '/procurement/orders',
    po1Edited,
    'submit',
    f.admin,
  );
  const po1Approved = await f.orderFire(
    '/procurement/orders',
    po1Submitted,
    'approve',
    f.reviewer.session,
  );
  expect(po1Approved.status).toBe('approved');
  const po1ApprovedDetail = await (
    await f.admin.fetch(`/procurement/orders/${po1Approved.id}`)
  ).json();
  expect(po1ApprovedDetail.data.taxRate).toBe('6');

  // 2. Warehouse sourceOptions: rich metadata in browse mode before full receipt
  const browseBefore = await (
    await f.admin.fetch(
      `/warehouse/documents/sourceOptions?kind=purchaseReceipt&subjectId=${f.a.id}&warehouseId=${f.warehouse.id}&page=1&pageSize=20`,
    )
  ).json();
  expect(browseBefore.meta.total).toBe(1);
  expect(browseBefore.data).toHaveLength(1);
  expect(browseBefore.data[0].id).toBe(po1Approved.id);
  expect(browseBefore.data[0].counterpartyName).toBe(
    'Shared counterparty identity',
  );
  expect(browseBefore.data[0].warehouseName).toBe(
    'Actual isolated order warehouse',
  );
  expect(browseBefore.data[0].occurredOn).toBe('2026-10-19');

  // Fully receive PO1 -> short WH code
  const receipt = await f.create('/warehouse/documents', {
    content: {
      subjectId: f.a.id,
      warehouseId: f.warehouse.id,
      kind: 'purchaseReceipt',
      purchaseOrderId: po1Approved.id,
      occurredOn: '2026-10-20',
      reason: 'Full receipt',
      notes: '',
      lines: [
        {
          id: randomUUID(),
          purchaseOrderLineId: browseBefore.data[0].lines[0].id,
          quantity: '10',
          quality: 'qualified',
          notes: '',
        },
      ],
    },
    requestKey: randomUUID(),
  });
  expect(receipt.code).toMatch(/^WH-\d{8}-0001$/u);
  await f.orderFire('/warehouse/documents', receipt, 'post', f.admin);

  // Browse mode MUST filter out exhausted PO1 & report total 0
  const browseAfter = await (
    await f.admin.fetch(
      `/warehouse/documents/sourceOptions?kind=purchaseReceipt&subjectId=${f.a.id}&warehouseId=${f.warehouse.id}&page=1&pageSize=20`,
    )
  ).json();
  expect(browseAfter.meta.total).toBe(0);
  expect(browseAfter.data).toEqual([]);

  // Lookup mode WITH sourceId MUST still return exhausted PO1 for draft/detail views
  const lookupExhausted = await (
    await f.admin.fetch(
      `/warehouse/documents/sourceOptions?kind=purchaseReceipt&subjectId=${f.a.id}&warehouseId=${f.warehouse.id}&sourceId=${po1Approved.id}&page=1&pageSize=1`,
    )
  ).json();
  expect(lookupExhausted.data).toHaveLength(1);
  expect(lookupExhausted.data[0].id).toBe(po1Approved.id);

  // 3. Opening stock (initial) optional unitPrice + conditional review policy
  const initDoc1 = await f.create('/warehouse/documents', {
    content: {
      subjectId: f.a.id,
      warehouseId: f.warehouse.id,
      kind: 'initial',
      initializationReference: `init-ref-${randomUUID()}`,
      occurredOn: '2026-10-20',
      reason: 'Opening balance',
      notes: '',
      lines: [
        {
          id: randomUUID(),
          selection: f.line('20').selection,
          quality: 'qualified',
          unitPrice: '88.50',
          notes: '',
        },
      ],
    },
    requestKey: randomUUID(),
  });
  expect(initDoc1.code).toMatch(/^WH-\d{8}-0002$/u);
  expect(initDoc1.lines[0].unitPrice).toBe('88.50');
  // Without stockDocuments review rules, initial can still post directly
  const postedInit1 = await f.orderFire(
    '/warehouse/documents',
    initDoc1,
    'post',
    f.admin,
  );
  expect(postedInit1.status).toBe('posted');

  // Once stockDocuments review rules ARE configured, initial requires review!
  await f.orderRules('stockDocuments');
  const initDoc2 = await f.create('/warehouse/documents', {
    content: {
      subjectId: f.a.id,
      warehouseId: f.warehouse.id,
      kind: 'initial',
      initializationReference: `init-ref-${randomUUID()}`,
      occurredOn: '2026-10-21',
      reason: 'Second opening balance under review policy',
      notes: '',
      lines: [
        {
          id: randomUUID(),
          selection: f.line('5').selection,
          quality: 'qualified',
          unitPrice: '90',
          notes: '',
        },
      ],
    },
    requestKey: randomUUID(),
  });
  const directPostBlocked = await send(
    f.admin,
    `/warehouse/documents/${initDoc2.id}/post`,
    mutation(initDoc2),
  );
  expect(directPostBlocked.status).toBe(400);
  const init2Submitted = await f.orderFire(
    '/warehouse/documents',
    initDoc2,
    'submit',
    f.admin,
  );
  const init2Approved = await f.orderFire(
    '/warehouse/documents',
    init2Submitted,
    'approve',
    f.reviewer.session,
  );
  const init2Posted = await f.orderFire(
    '/warehouse/documents',
    init2Approved,
    'post',
    f.admin,
  );
  expect(init2Posted.status).toBe('posted');

  // 4. Short sequential codes for PR, TR, SC + PR progress() on draft returns 200 zeroed + reviewer /sources access + shortName on companies
  const pr = await f.draft(f.m.content);
  expect(pr.code).toMatch(/^PR-\d{8}-0001$/u);

  // Calling /progress on a draft PR must return 200 with empty/zeroed progress (not 400!)
  const draftProgressRes = await f.admin.fetch(
    `/procurement/requests/${pr.id}/progress`,
  );
  expect(draftProgressRes.status).toBe(200);
  const draftProgress = (await draftProgressRes.json()).data;
  expect(draftProgress.requestId).toBe(pr.id);
  expect(draftProgress.lines).toHaveLength(1);
  expect(draftProgress.lines[0].orderedBaseQuantity).toBe('0');
  expect(draftProgress.lines[0].receivedBaseQuantity).toBe('0');

  // Reviewer with procurement.requests:review can read /sources without 403
  const reviewerSourcesRes = await f.reviewer.session.fetch(
    `/procurement/requests/${pr.id}/sources`,
  );
  expect(reviewerSourcesRes.status).toBe(200);

  const wh2 = await f.create('/materials/warehouses', {
    name: 'Secondary destination warehouse',
    subjectId: f.a.id,
  });
  const tr = await f.create('/warehouse/transfers', {
    content: {
      subjectId: f.a.id,
      warehouseId: f.warehouse.id,
      destinationWarehouseId: wh2.id,
      occurredOn: '2026-10-21',
      reason: 'Rebalance',
      notes: '',
      lines: [
        {
          id: randomUUID(),
          selection: f.line('2').selection,
          notes: '',
        },
      ],
    },
    requestKey: randomUUID(),
  });
  expect(tr.code).toMatch(/^TR-\d{8}-0001$/u);

  const sc = await f.create('/warehouse/counts', {
    content: {
      subjectId: f.a.id,
      warehouseId: f.warehouse.id,
      occurredOn: '2026-10-21',
      reason: 'Cycle count',
      notes: '',
    },
    requestKey: randomUUID(),
  });
  expect(sc.code).toMatch(/^SC-\d{8}-0001$/u);

  await database
    .repository('orgSubjects')
    .updateOne({ filter: { id: f.a.id }, values: { shortName: '一厂' } });
  const whCompanies = await (
    await f.admin.fetch('/warehouse/documents/companies')
  ).json();
  const companyA = (
    whCompanies.data as Array<{ id: string; shortName?: string }>
  ).find((item) => item.id === f.a.id);
  expect(companyA?.shortName).toBe('一厂');
});

test('syncs warehouse capacity with salesWarehouseLimits, filters warehouse orgSubjects to companies, and auto-generates tagLink names', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);

  // Create both a group-level subject and a company-level subject to verify
  // options('warehouses') includes only type='company' subjects
  const groupSubject = await f.create('/organization/subjects', {
    name: 'Parent Holding Group',
    code: `GRP-${randomUUID().slice(0, 6)}`,
    type: 'group',
  });
  const sector = await f.create('/organization/sectors', {
    name: 'Slag sector',
    code: `SEC-${randomUUID().slice(0, 6)}`,
  });
  const companySubject = await f.create('/organization/subjects', {
    name: 'Slag Operating Plant Co',
    code: `CO-${randomUUID().slice(0, 6)}`,
    type: 'company',
    sectorId: sector.id,
    regionId: '00000000-0000-4000-8000-000000000001',
  });

  // Create warehouse WITH capacity, capacityUnitId, warnPercent
  const whWithCap = await f.create('/materials/warehouses', {
    name: 'Slag Silo #1',
    subjectId: f.a.id,
    capacity: '4500.5',
    capacityUnitId: f.m.each.id,
    warnPercent: 85,
  });
  expect(whWithCap.capacity).toBe('4500.5');
  expect(whWithCap.capacityUnitId).toBe(f.m.each.id);
  expect(whWithCap.warnPercent).toBe(85);

  const limitRow = await database
    .repository('salesWarehouseLimits')
    .findOne({ filter: { warehouseId: whWithCap.id } });
  expect(limitRow).toBeTruthy();
  expect(limitRow?.capacity).toBe('4500.5');
  expect(Number(limitRow?.warnPercent)).toBe(85);

  // List & detail both expose capacity fields
  const detail = await (
    await f.admin.fetch(`/materials/warehouses/${whWithCap.id}`)
  ).json();
  expect(detail.data.capacity).toBe('4500.5');
  expect(detail.data.capacityUnitName).toBe(f.m.each.name);
  expect(detail.data.warnPercent).toBe(85);

  const list = await (await f.admin.fetch('/materials/warehouses')).json();
  const listed = (list.data as Array<Record<string, unknown>>).find(
    (item) => item.id === whWithCap.id,
  );
  expect(listed?.capacity).toBe('4500.5');
  expect(listed?.warnPercent).toBe(85);

  // Clearing capacity deletes the salesWarehouseLimits row
  const cleared = await send(
    f.admin,
    `/materials/warehouses/${whWithCap.id}`,
    {
      version: detail.data.version,
      reason: 'Remove capacity limit',
      name: 'Slag Silo #1',
      subjectId: f.a.id,
      capacity: null,
      capacityUnitId: null,
      warnPercent: null,
    },
    'PATCH',
  );
  expect(cleared.status).toBe(200);
  const deletedLimit = await database
    .repository('salesWarehouseLimits')
    .findOne({ filter: { warehouseId: whWithCap.id } });
  expect(deletedLimit).toBeUndefined();

  // options('warehouses') excludes type='group' orgSubjects and provides active units
  const whOptions = await (
    await f.admin.fetch('/materials/options?kind=warehouses')
  ).json();
  const subjectIds = (
    whOptions.data.orgSubjects.rows as Array<{ id: string }>
  ).map((row) => row.id);
  expect(subjectIds).toContain(companySubject.id);
  expect(subjectIds).not.toContain(groupSubject.id);
  expect(whOptions.data.units.rows.length).toBeGreaterThan(0);

  // tagLinks auto-generates name when omitted
  const tag = await f.create('/materials/tags', {
    name: '核心产品',
    appliesTo: 'skus',
  });
  const tagLink = await f.create('/materials/tagLinks', {
    tagId: tag.id,
    targetKind: 'skus',
    targetId: f.m.sku.id,
  });
  expect(tagLink.name).toBe(`核心产品 · ${f.m.sku.name}`);
});
