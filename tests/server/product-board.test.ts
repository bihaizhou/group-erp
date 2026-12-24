// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { createAppTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';
import { createStandaloneServer } from '../../server/standalone.js';
import { loadProjectInputs } from '../../server/providers/sales-project-cards.js';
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
test('product board scopes, validates and shares versioned product and metric layouts', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  for (const id of [f.a.id, f.b.id])
    await database.repository('orgSubjects').updateOne({
      filter: { id },
      values: {
        type: 'company',
        shortName: id === f.a.id ? 'River Plant' : null,
      },
    });
  const path = '/operations/product-board',
    query = path + '?date=2026-12-23&months=12';
  const sku = String(f.m.sku.id),
    id = f.a.id;
  const anon = await testApp.fetch(
    new Request('http://localhost/main/api' + query),
  );
  expect(anon.status).toBe(401);
  expect((await f.reviewer.session.fetch(query)).status).toBe(403);
  expect((await f.reviewer.session.fetch('/operations/projects')).status).toBe(
    403,
  );
  const choices = await f.admin.fetch('/operations/projects');
  const directory = await choices.json();
  expect(directory.data.map((row: { id: string }) => row.id)).toEqual(
    expect.arrayContaining([id, f.b.id]),
  );
  expect(directory.meta.total).toBe(directory.data.length);
  expect(directory.data).toContainEqual(
    expect.objectContaining({ id, shortName: 'River Plant' }),
  );
  const found = await f.admin.fetch(
    '/operations/companies?q=river%20plant&page=1&pageSize=20',
  );
  expect((await found.json()).data.map((p: { id: string }) => p.id)).toEqual([
    id,
  ]);
  const options = await f.admin.fetch(path + '/catalog?subjectId=' + id);
  expect(options.status).toBe(200);
  expect(
    (await options.json()).data.items.some((r: { id: string }) => r.id === sku),
  ).toBe(true);
  const layout = {
    categories: ['non-ferrous'],
    products: [{ id: sku, category: 'non-ferrous', visible: true }],
    metrics: [
      {
        name: 'Output per 1000',
        left: 'output',
        op: '/',
        right: 'processed',
        unit: 'kg/t',
        digits: 3,
        factor: 1000,
        visible: true,
      },
    ],
  };
  const initial = { layout, subjectId: id, version: 0 };
  const put = (value: unknown) => ({
    method: 'PUT',
    headers: {
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
      'content-type': 'application/json',
      origin: 'http://localhost',
    },
    body: JSON.stringify(value),
  });
  const request = put(initial);
  expect((await f.reviewer.session.fetch(path, request)).status).toBe(403);
  const save = await f.admin.fetch(path, request);
  expect(save.status, await save.clone().text()).toBe(200);
  const replay = await f.admin.fetch(path, request);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect((await f.admin.fetch(path, put(initial))).ok).toBe(false);
  for (const change of [
    { categories: ['incorrect'] },
    { products: [...layout.products, ...layout.products] },
    { products: [{ ...layout.products[0], id: randomUUID() }] },
    { metrics: [{ ...layout.metrics[0], op: 'script' }] },
    { metrics: [] },
  ]) {
    expect(
      (
        await f.admin.fetch(
          path,
          put({ ...initial, layout: { ...layout, ...change }, version: 1 }),
        )
      ).ok,
    ).toBe(false);
  }
  const read = await f.admin.fetch(query);
  expect(read.status, await read.clone().text()).toBe(200);
  const body = (await read.json()).data;
  expect(body.periods).toHaveLength(12);
  expect(body.companies).toContainEqual(
    expect.objectContaining({ id, layout, version: 1 }),
  );
  expect(body.companies).toContainEqual(
    expect.objectContaining({ id: f.b.id, layout: null, version: 0 }),
  );
  const sales = await f.admin.fetch(
    '/sales/analytics?boardDate=2026-12-23&scope=company&months=3',
  );
  expect((await sales.json()).data.boards[id].layout).toEqual(layout);
  const next = await f.admin.fetch(
    path,
    put({
      ...initial,
      version: 1,
      layout: {
        ...layout,
        categories: ['renamed'],
        products: [{ ...layout.products[0], category: 'renamed' }],
      },
    }),
  );
  expect(next.status, await next.clone().text()).toBe(200);
  const reset = await f.admin.fetch(
    path,
    put({ subjectId: id, version: 2, layout: null }),
  );
  expect(reset.status, await reset.clone().text()).toBe(200);
  expect(
    (await (await f.admin.fetch(query)).json()).data.companies.find(
      (co: { id: string }) => co.id === id,
    ).layout,
  ).toBeNull();
});

test('project trends count each report once and keep day, material, company and month boundaries', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const sku = String(f.m.sku.id),
    second = randomUUID();
  const unit = await f.create('/organization/units', {
    code: 'TREND-U',
    name: 'Processing',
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
  for (const [date, status] of [
    ['2026-11-30', 'confirmed'],
    ['2026-12-01', 'confirmed'],
    ['2026-12-02', 'draft'],
    ['2026-12-03', 'confirmed'],
    ['2026-12-04', 'confirmed'],
  ]) {
    const reportId = randomUUID();
    await database.repository('prdShiftReports').createOne({
      values: {
        ...common,
        id: reportId,
        reportDate: date,
        shift: 'day',
        status,
        processedQuantity: '100.125',
      },
    });
    if (date === '2026-12-01') continue;
    for (const [skuId, role, qty, subjectId] of [
      [sku, 'product', '1.234', f.a.id],
      [second, 'byproduct', '6.2', f.a.id],
      [randomUUID(), 'product', '77', f.b.id],
      [randomUUID(), 'input', '400', f.a.id],
    ]) {
      await database.repository('prdShiftReportMaterials').createOne({
        values: {
          ...common,
          subjectId,
          id: randomUUID(),
          reportId,
          skuId,
          role,
          quantity: qty,
        },
      });
    }
  }
  await database
    .repository('orgSubjects')
    .updateOne({ filter: { id: f.a.id }, values: { type: 'company' } });
  await database
    .repository('orgSubjects')
    .updateOne({ filter: { id: f.b.id }, values: { type: 'company' } });
  const path = '/operations/performance?date=2026-12-03&subjectId=' + f.a.id;
  const headers = {
    'content-type': 'application/json',
    origin: 'http://localhost',
  };
  const goal = await f.admin.fetch('/operations/targets', {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      subjectId: f.a.id,
      period: '2026-12',
      metric: 'processed',
      targetValue: '2000',
    }),
  });
  expect(goal.status, await goal.clone().text()).toBe(200);
  for (const [businessDate, subjectId, grossTons] of [
    ['2026-11-30', f.a.id, 13],
    ['2026-12-03', f.a.id, 42],
    ['2026-12-04', f.a.id, 50],
    ['2026-12-03', f.b.id, 33],
  ] as const) {
    const intake = await f.admin.fetch('/slag/weighbills', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        subjectId,
        businessDate,
        sourceName: 'Power plant',
        settlementMode: 'disposal_fee',
        plateNo: 'A12345',
        grossTons,
        tareTons: 12,
      }),
    });
    expect(intake.status, await intake.clone().text()).toBe(201);
  }
  expect((await f.reviewer.session.fetch(path)).status).toBe(403);
  // Finance summary grants and sales order grants are independent.
  const director = await f.person('Operations finance reader');
  const grant = async (all: boolean) => {
    const role = await f.authz.permissionSets.create({
      key: randomUUID(),
      title: 'Operations financial scope ' + String(all),
      grants: [
        ...['operations-overview', 'finance-overview'].map((id) => ({
          resource: { type: 'page' as const, id },
          actions: [{ action: 'access' }],
        })),
        {
          resource: { type: 'settings', id: 'production' },
          actions: [{ action: 'read' }],
        },
        {
          resource: { type: 'settings', id: 'operations' },
          actions: [{ action: 'read' }, { action: 'readAll' }],
        },
        {
          resource: { type: 'settings', id: 'finance' },
          actions: all
            ? [{ action: 'read' }, { action: 'readAll' }]
            : [{ action: 'read' }],
        },
      ],
    });
    await f.authz.permissionSets.assign({
      permissionSet: role.key,
      subject: { type: 'user', id: director.user.id },
    });
  };
  await grant(false);
  const partial = await director.session.fetch(path);
  expect(partial.status, await partial.clone().text()).toBe(200);
  expect((await partial.json()).data.projects[0]).toMatchObject({
    ledger: null,
    shifts: [],
    target: null,
  });
  await grant(true);
  const finance = await director.session.fetch(path);
  expect((await finance.json()).data.projects[0].ledger).toMatchObject({
    net: 30,
  });
  const board = await director.session.fetch(
    '/operations/product-board?date=2026-12-03',
  );
  expect((await board.json()).data.access.sales).toBe(false);
  const performance = await f.admin.fetch(path);
  expect(performance.status, await performance.clone().text()).toBe(200);
  const report = (await performance.json()).data;
  expect(report.projects).toHaveLength(1);
  expect(report.access).toEqual({
    production: true,
    shifts: true,
    ledger: true,
    targets: true,
  });
  const project = report.projects[0];
  expect(project.days.map((d: { date: string }) => d.date).sort()).toEqual([
    '2026-11-30',
    '2026-12-01',
    '2026-12-03',
  ]);
  expect(project.shifts).toMatchObject([
    { unitId: unit.id, shift: 'day', reports: 1, processed: 100.125 },
  ]);
  expect(project.target).toBe(2000);
  expect(project.days).toContainEqual(
    expect.objectContaining({ date: '2026-12-03', intake: 30, pending: 1 }),
  );
  expect(project.ledger).toMatchObject({ shipments: 0, cost: 0, net: 30 });
  const all = await f.admin.fetch(
    '/operations/performance?date=2026-12-03&horizon=year',
  );
  expect((await all.json()).data.projects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: f.a.id,
        ledger: expect.objectContaining({ net: 31 }),
      }),
      expect.objectContaining({
        id: f.b.id,
        ledger: expect.objectContaining({ net: 21 }),
      }),
    ]),
  );
  const pending = await f.admin.fetch(path.replace('12-03', '12-02'));
  expect((await pending.json()).data.projects[0].shifts).toMatchObject([
    { drafts: 1, reports: 0, processed: 0 },
  ]);
  const result = await loadProjectInputs(
    database.connection(),
    [],
    [f.a.id],
    '2026-11-01',
    '2026-12-03',
    '2026-12-03',
  );
  expect([...result.production.keys()]).toEqual([f.a.id]);
  const months = result.production.get(f.a.id)!;
  expect(months.get('2026-11')?.tons).toBe(100.125);
  expect(months.get('2026-12')?.tons).toBe(200.25);
  expect(months.get('2026-12')?.output).toEqual(
    new Map([
      [sku, 1.234],
      [second, 6.2],
    ]),
  );
  expect(result.daily.get(f.a.id)).toEqual(months.get('2026-12')?.output);
  const none = await loadProjectInputs(
    database.connection(),
    [],
    [f.b.id],
    '2026-11-01',
    '2026-12-03',
  );
  expect(none.production.size).toBe(0);
  expect(none.daily.size).toBe(0);
  await database
    .repository('orgSubjects')
    .updateOne({ filter: { id: f.a.id }, values: { type: 'group' } });
  const overview = await f.admin.fetch(
    '/operations/overview?scope=projects&date=2026-12-03',
  );
  expect((await f.admin.fetch(path)).status).toBe(403);
  expect(overview.status).toBe(200);
  expect((await overview.json()).data.production.reports).toBe(0);
});
